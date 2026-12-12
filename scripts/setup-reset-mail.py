#!/usr/bin/env python3
"""Configure only the password reset sender for strova.service. Never sends a message."""
import getpass
import os
import re
import smtplib
import ssl
import subprocess
import sys
import tempfile
from pathlib import Path

SENDER = "strova-help@mail.ru"
SECRET = Path("/etc/strova/reset-mail.env")
DROPIN = Path("/etc/systemd/system/strova.service.d/55-reset-mail.conf")
UNIT = ("[Service]\nEnvironmentFile=" + str(SECRET) + "\n").encode()
KEY = "STROVA_RESET_MAIL_PASSWORD="


def save(path, content):
    path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    file = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with file:
            os.fchmod(file.fileno(), 0o600)
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
        os.replace(file.name, path)
    finally:
        if os.path.exists(file.name):
            os.unlink(file.name)


def check(password):
    try:
        with smtplib.SMTP_SSL("smtp.mail.ru", 465, timeout=15, context=ssl.create_default_context()) as server:
            server.login(SENDER, password)
    except smtplib.SMTPAuthenticationError:
        sys.exit("Mail отклонил вход. Проверьте ящик и пароль для внешнего приложения с доступом к SMTP.")
    except (smtplib.SMTPException, OSError):
        sys.exit("Не удалось подключиться к smtp.mail.ru по TLS. Проверьте исходящий порт 465 на сервере.")
    print("SMTP_OK — Mail принял вход. Писем не отправляли.")


def main():
    if os.geteuid() != 0:
        sys.exit("Запустите на сервере сайта от root.")
    if sys.argv[1:] not in ([], ["--check"]):
        sys.exit("Доступна проверка без изменений с параметром --check")
    if SECRET.is_symlink() or DROPIN.is_symlink():
        sys.exit("Обнаружена символическая ссылка. Настройки не изменены.")
    if "--check" in sys.argv:
        if not SECRET.is_file() or not DROPIN.is_file() or DROPIN.read_bytes() != UNIT:
            sys.exit("Сначала запустите настройку без --check.")
        raw = SECRET.read_text().strip()
        if not raw.startswith(KEY):
            sys.exit("Проверьте файл настроек.")
        return check(raw[len(KEY):])
    if not sys.stdin.isatty():
        sys.exit("Для скрытого ввода откройте интерактивный терминал.")
    if DROPIN.exists() and DROPIN.read_bytes() != UNIT:
        sys.exit("Файл службы с таким именем уже используется. Настройки не изменены.")
    if SECRET.exists() and not re.fullmatch(KEY + r"[A-Za-z0-9._+=/@%-]{8,128}\n?", SECRET.read_text()):
        sys.exit("Файл настроек занят. Ничего не изменено.")
    if subprocess.run(["systemctl", "cat", "strova.service"], stdout=subprocess.DEVNULL).returncode:
        sys.exit("Служба strova.service не найдена. Проверьте, что это сервер сайта.")
    password = getpass.getpass("Пароль для внешнего приложения Mail (" + SENDER + ", ввод скрыт) > ").strip()
    if not re.fullmatch(r"[A-Za-z0-9._+=/@%-]{8,128}", password):
        sys.exit("Вставьте пароль приложения Mail без пробелов. Настройки не изменены.")
    check(password)
    save(SECRET, (KEY + password + "\n").encode())
    save(DROPIN, UNIT)
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    print("Настройки сохранены. Для применения перезапустите strova.service после успешной сборки.")


if __name__ == "__main__":
    main()
