"use client";

import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Mail } from "lucide-react";
import { startTransition, useEffect, useRef, useState, type FormEvent } from "react";
import { isSecurityClientError, securityRequest } from "@/lib/accountSecurityClient";

const signIn = "/auth?mode=login";
const openApp = "stroikamobile://auth?mode=login";
const button = "flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[#0057ff] px-4 py-3.5 text-center font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-60";
type Screen = "loading" | "edit" | "invalid" | "uncertain" | "done";

export default function ResetPasswordPage() {
  const token = useRef("");
  const [screen, setScreen] = useState<Screen>("loading");
  const [fromApp, setFromApp] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    function receiveLink() {
      if (token.current && !window.location.hash) return;
      const params = new URLSearchParams(window.location.hash.slice(1));
      token.current = params.get("token") || "";
      // The secret never goes into a query string, account, persistent store or deep link.
      window.history.replaceState(window.history.state, "", window.location.pathname);
      startTransition(() => {
        setFromApp(params.get("source") === "app");
        setError("");
        setScreen(/^[0-9a-f]{64}$/.test(token.current) ? "edit" : "invalid");
      });
    }
    receiveLink();
    window.addEventListener("hashchange", receiveLink);
    return () => window.removeEventListener("hashchange", receiveLink);
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password") || "");
    if (password.length < 8 || !password.trim()) return setError("Введите не менее 8 символов.");
    if (new TextEncoder().encode(password).length > 256) return setError("Пароль слишком длинный. Сократите его.");
    if (password !== data.get("repeat")) return setError("Пароли не совпадают. Проверьте оба поля.");
    setError("");
    setBusy(true);
    try {
      const result = await securityRequest<{ changed: boolean }>("password-reset-confirm",
        { token: token.current, password }, null, { timeoutMs: 40_000 });
      if (result.changed !== true) throw new Error();
      form.reset();
      token.current = "";
      setScreen("done");
    } catch (reason) {
      if (isSecurityClientError(reason) && reason.code === "security/reset-invalid") {
        token.current = "";
        setScreen("invalid");
      } else if (isSecurityClientError(reason) && reason.code === "security/reset-incomplete") {
        token.current = "";
        setScreen("uncertain");
      } else {
        setError(isSecurityClientError(reason) ? reason.message : "Не удалось получить ответ. Попробуйте ещё раз.");
      }
    } finally { setBusy(false); }
  }

  const done = screen === "done", invalid = screen === "invalid", uncertain = screen === "uncertain";
  const Icon = done ? CheckCircle2 : invalid ? Mail : KeyRound;
  return (
    <main className="min-h-[75svh] bg-[#f4f7fc] px-4 pt-8 pb-32 sm:pt-16">
      <section aria-live="polite" className="mx-auto max-w-[454px] rounded-[28px] border border-blue-100 bg-white p-6 text-slate-950 shadow-[0_12px_42px_rgba(27,65,123,0.07)] sm:p-9">
        <span className="mb-5 inline-flex size-14 items-center justify-center rounded-[18px] bg-blue-50 text-[#0057ff]">
          <Icon size={28} aria-hidden />
        </span>
        {screen === "loading" ? <p role="status">Открываем ссылку…</p> : screen === "edit" ? (
          <>
            <h1 className="text-[27px] leading-tight font-black">Новый пароль</h1>
            <p className="mt-2 mb-6 leading-6 text-slate-600">Он будет действовать и на сайте, и в приложении Стровы.</p>
            <form onSubmit={save} className="space-y-4">
              {["password", "repeat"].map((name, index) => (
                <div key={name}>
                  <label htmlFor={name} className="mb-2 block text-sm font-bold">{index ? "Повторите пароль" : "Придумайте пароль"}</label>
                  <div className="relative">
                    <input id={name} name={name} type={visible ? "text" : "password"} required minLength={8} maxLength={256}
                      autoComplete="new-password" autoCapitalize="none" spellCheck={false} readOnly={busy}
                      placeholder={index ? "Ещё раз" : "Не менее 8 символов"}
                      className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-3.5 pr-14 pl-4 text-base focus:border-blue-500 focus:outline-2 focus:outline-blue-100" />
                    {!index && <button type="button" aria-label={visible ? "Скрыть оба пароля" : "Показать оба пароля"}
                      aria-pressed={visible} onClick={() => setVisible(v => !v)} className="absolute inset-y-0 right-0 flex w-13 items-center justify-center text-slate-500">
                      {visible ? <EyeOff size={20} /> : <Eye size={20} />}
                    </button>}
                  </div>
                </div>
              ))}
              {error && <p role="alert" className="text-sm leading-5 text-rose-700">{error}</p>}
              <button type="submit" className={button} disabled={busy}>
                {busy && <Loader2 className="animate-spin" size={18} />}{busy ? "Сохраняем…" : "Сохранить пароль"}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="text-[27px] leading-tight font-black">{done ? "Пароль изменён" : invalid ? "Ссылка недействительна" : "Проверьте вход"}</h1>
            <p className="mt-3 mb-6 leading-6 text-slate-600">{done
              ? "Войдите с новым паролем. Если включена двухэтапная защита, понадобится ещё и код подтверждения."
              : invalid ? "Откройте ссылку из письма ещё раз. Если она уже использована или прошло 30 минут, нажмите «Забыли пароль» на странице входа."
              : "Не удалось подтвердить смену пароля. Попробуйте войти с новым паролем. Если не получится, через две минуты запросите новое письмо."}</p>
            {fromApp && (done || uncertain) && <a className={button} href={openApp}>Вернуться в приложение</a>}
            <a href={signIn} className={fromApp && !invalid ? "mt-3 block py-2 text-center font-bold text-[#0057ff]" : button}>
              {invalid ? "Перейти ко входу" : "Войти на сайте"}
            </a>
          </>
        )}
      </section>
    </main>
  );
}
