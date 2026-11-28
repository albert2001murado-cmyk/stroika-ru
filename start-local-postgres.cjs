#!/usr/bin/env node
'use strict';

// Run from the website project on your computer. Connection credentials remain
// in process memory and are never written to a file or passed in CLI arguments.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const SSH_TARGET = process.argv[2] || 'root@62.113.110.174';
const LOCAL_DATABASE_PORT = 16544;
const WEBSITE_DATABASE_PORT = 16543;
const WEB_PORT = 3000;
const root = process.cwd();
let ssh;
let runner;
let stopped = false;
let setupTimer;

function stopRunner() {
  if (!runner?.pid || runner.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(runner.pid), '/T', '/F'], {
      stdio: 'ignore', windowsHide: true, timeout: 5000,
    });
  } else {
    try { process.kill(-runner.pid, 'SIGTERM'); }
    catch { try { runner.kill('SIGTERM'); } catch {} }
  }
}

function finish(code, message) {
  if (stopped) return;
  stopped = true;
  process.exitCode = code;
  clearTimeout(setupTimer);
  if (message) console.error(message);
  stopRunner();
  if (ssh) {
    // The remote command reads stdin, so EOF ends it without a lingering process.
    try { ssh.stdin.end(); } catch {}
    const closeTimer = setTimeout(() => {
      if (ssh.exitCode === null) ssh.kill('SIGTERM');
    }, 1500);
    closeTimer.unref();
  }
}

function readProject() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Эта команда предназначена для локальной разработки.');
  }
  if (process.argv.length > 3 || !/^[A-Za-z0-9._-]+@[A-Za-z0-9][A-Za-z0-9.-]*$/.test(SSH_TARGET)) {
    throw new Error('Адрес SSH должен иметь вид root@адрес-сервера.');
  }
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('Запустите команду из папки сайта, где находится package.json.'); }
  if (!pkg.dependencies?.next || !pkg.scripts?.dev || !fs.existsSync(path.join(root, 'src/lib/database/postgres.ts'))) {
    throw new Error('Нужен проект сайта с обновлением для PostgreSQL.');
  }
  try { require.resolve('pg', { paths: [root] }); }
  catch { throw new Error('Сначала установите зависимости сайта: npm ci --include=dev'); }
}

function localConnection(raw) {
  let url;
  try { url = new URL(raw.trim()); }
  catch { throw new Error('Не удалось прочитать параметры подключения с сервера.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
      url.port !== String(WEBSITE_DATABASE_PORT) || url.pathname !== '/postgres' || !url.username || !url.password) {
    throw new Error('Параметры подключения на сервере отличаются от ожидаемых.');
  }
  url.port = String(LOCAL_DATABASE_PORT);
  return url.href;
}

function waitForConnection() {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let ready = false;
    ssh = spawn('ssh', [
      '-T', '-o', 'ExitOnForwardFailure=yes',
      '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
      '-L', `127.0.0.1:${LOCAL_DATABASE_PORT}:127.0.0.1:${WEBSITE_DATABASE_PORT}`,
      SSH_TARGET,
      'cat /etc/strova-postgres/connection.env && exec cat >/dev/null',
    ], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
    ssh.stdin.on('error', () => {});
    setupTimer = setTimeout(() => {
      reject(new Error('Не удалось открыть SSH-соединение. Проверьте доступ к серверу сайта.'));
    }, 180_000);
    ssh.stdout.on('data', chunk => {
      if (ready || stopped) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 65_536) {
        reject(new Error('Сервер вернул неожиданный ответ.')); return;
      }
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, '');
        buffer = buffer.slice(end + 1);
        const prefix = 'STROVA_DATABASE_URL=';
        if (!line.startsWith(prefix)) continue;
        try {
          const connection = localConnection(line.slice(prefix.length));
          ready = true;
          buffer = '';
          clearTimeout(setupTimer);
          resolve(connection);
        } catch (error) { reject(error); }
        return;
      }
    });
    ssh.once('error', error => {
      reject(new Error(error.code === 'ENOENT'
        ? 'Команда ssh не найдена. В Windows установите компонент «Клиент OpenSSH».'
        : 'Не удалось запустить SSH-соединение.'));
    });
    ssh.once('close', () => {
      if (!ready) reject(new Error('SSH-соединение закрылось до получения настроек.'));
      else if (!stopped) finish(1, 'Соединение с сервером прервано. Локальный сайт остановлен; запустите команду повторно.');
    });
  });
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    if (stopped) return resolve(1);
    runner = spawn(command, args, {
      cwd: root, env, stdio: 'inherit', detached: process.platform !== 'win32',
    });
    runner.once('error', () => reject(new Error('Не удалось запустить команду проекта.')));
    runner.once('close', code => { runner = undefined; resolve(code ?? 1); });
  });
}

async function main() {
  readProject();
  console.log('Подключаем localhost к PostgreSQL через сервер сайта: ' + SSH_TARGET);
  console.log('Это рабочая база: изменения данных здесь будут видны на сайте.');
  console.log('Если SSH запросит пароль, введите пароль доступа к серверу сайта.');
  const connection = await waitForConnection();
  if (stopped) return;
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    STROVA_DATABASE_BACKEND: 'postgres',
    STROVA_DATABASE_URL: connection,
    STROVA_BACKGROUND_WORKERS_ENABLED: 'false',
    STROVA_RUN_LOCAL_WORKERS: 'false',
  };
  const check = path.join(root, 'scripts/postgres/check-connection.cjs');
  if (fs.existsSync(check)) {
    const result = await run(process.execPath, [check], env);
    if (stopped) return;
    if (result !== 0) throw new Error('Проверка PostgreSQL не прошла. Сайт не запущен.');
  }
  console.log('POSTGRES_LOCAL_READY — открывайте http://localhost:3000 после запуска Next.js.');
  const code = process.platform === 'win32'
    ? await run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm run dev -- --port ${WEB_PORT}`], env)
    : await run('npm', ['run', 'dev', '--', '--port', String(WEB_PORT)], env);
  finish(code);
}

process.on('SIGINT', () => finish(0));
process.on('SIGTERM', () => finish(0));
main().catch(error => finish(1, 'LOCAL_POSTGRES_STOPPED: ' + error.message));
