"use client";
import { emailError, cityError } from "@/lib/contact-validation";
import { FREE_CATALOG_INFO, isFreeCatalog } from "@/lib/free-placement";
import { authDestination } from "@/lib/placement-navigation";
import CityInput from "@/components/CityInput";
import { FieldError, useFormFeedback, fieldProps, cleanMessage } from "@/components/FormFeedback";
import { individualNameError, individualNameFields } from "@/lib/individual-name";
import MfaChallenge from "@/components/MfaChallenge";
import { useMfaChallenge } from "@/lib/useMfaChallenge";

import { useAuth } from "@/components/AuthProvider";
import {
  formatRussianPhoneInput,
  normalizeRussianPhone as normalizePhoneForStorage,
  russianPhoneError,
} from "@/lib/phone";
import { expectedInnLength, isValidRussianInn, normalizeInn } from "@/lib/company-verification";
import type { AccountType, CompanyLookupResult } from "@/types";
import {
  ArrowLeft,
  BadgeCheck,
  Building2,
  Check,
  CheckCircle2,
  HardHat,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Phone,
  Search,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";

type LookupState = "idle" | "loading" | "success" | "error";

function normalizeRussianPhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.length > 10 && (digits.startsWith("7") || digits.startsWith("8"))) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 10);
}

function formatRussianPhone(digits: string) {
  const value = normalizeRussianPhone(digits);
  const parts = [value.slice(0, 3), value.slice(3, 6), value.slice(6, 8), value.slice(8, 10)].filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return `(${parts[0]}`;
  return `(${parts[0]}) ${parts.slice(1).join("-")}`;
}

function readableAuthError(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error ? String((error as { code?: unknown }).code || "") : "";
  if (code === "auth/email-already-in-use") return "Эта почта уже зарегистрирована, перейдите во вкладку «Вход»";
  if (code === "auth/phone-number-already-in-use") return "Номер уже зарегистрирован, войдите в свой аккаунт";
  if (code === "auth/invalid-email") return "Введите адрес в формате name@example.ru";
  if (code === "auth/weak-password") return "Выберите более надёжный пароль";
  if (code.includes("invalid-phone-number")) return "Проверьте номер телефона.";
  if (code.includes("invalid-verification-code")) return "Неверный SMS-код.";
  if (code.includes("too-many-requests")) return "Слишком много попыток. Попробуйте немного позже.";
  if (code.includes("invalid-credential")) return "Неверный телефон, почта или пароль.";
  if (error instanceof Error) return error.message;
  return "Не получилось войти или зарегистрироваться.";
}

export default function AuthPage() {
  const router = useRouter();
  const { form, errors, report, clear } = useFormFeedback();
  const mfa = useMfaChallenge();
  const { register, login, resetPassword } = useAuth();

  const [mode, setMode] = useState<"register" | "login">("register");
  const [continuation, setContinuation] = useState("");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("mode") === "login") setMode("login");
    const next = new URL(authDestination(window.location.search), window.location.origin);
    const catalog = next.searchParams.get("catalog");
    if (next.pathname === "/requests/new") setContinuation("Дальше откроется форма заявки");
    if (next.pathname === "/post/new")
      setContinuation(
        isFreeCatalog(catalog)
          ? `Вы продолжите размещение в каталоге «${FREE_CATALOG_INFO[catalog].title}»`
          : "Дальше вы сможете выбрать каталог для объявления",
      );
  }, []);
  const [loginMethod, setLoginMethod] = useState<"email" | "phone">("email");
  const [rememberMe, setRememberMe] = useState(true);
  const [loginPhone, setLoginPhone] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("individual");
  const [inn, setInn] = useState("");
  const [company, setCompany] = useState<CompanyLookupResult | null>(null);
  const [lookupState, setLookupState] = useState<LookupState>("idle");
  const [lookupError, setLookupError] = useState("");
  const [city, setCity] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [legalAccepted, setLegalAccepted] = useState(false);

  const isBusiness = accountType === "ip" || accountType === "ooo";
  const innLength = useMemo(() => expectedInnLength(accountType), [accountType]);

  function selectAccountType(next: AccountType) {
    setAccountType(next);
    clear("displayName");
    setInn("");
    setCompany(null);
    setLookupState("idle");
    setLookupError("");
    setError("");
  }

  useEffect(() => {
    if (!isBusiness || !innLength) return;

    const normalized = normalizeInn(inn);
    setCompany(null);
    setLookupError("");

    if (!normalized) {
      setLookupState("idle");
      return;
    }

    if (normalized.length !== innLength) {
      setLookupState("idle");
      return;
    }

    if (!isValidRussianInn(normalized)) {
      setLookupState("error");
      setLookupError("Контрольные цифры ИНН не совпадают. Проверьте номер.");
      return;
    }

    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      setLookupState("loading");

      try {
        const response = await fetch("/api/company-by-inn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ inn: normalized, accountType }),
          signal: controller.signal,
        });

        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload.error || "Не получилось проверить ИНН.");
        }

        setCompany(payload.company as CompanyLookupResult);
        setLookupState("success");
      } catch (lookupFailure) {
        if (lookupFailure instanceof DOMException && lookupFailure.name === "AbortError") {
          return;
        }

        setLookupState("error");
        setLookupError(lookupFailure instanceof Error ? lookupFailure.message : "Не получилось проверить ИНН.");
      }
    }, 550);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [accountType, inn, innLength, isBusiness]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");

    if (sending) return;
    if (mode === "register") {
      const invalid = report({
        displayName: isBusiness
          ? displayName.trim()
            ? null
            : "Укажите имя представителя"
          : individualNameError(displayName),
        city: cityError(city),
        phone: russianPhoneError(phone),
        email: emailError(email),
        password: password.length < 6 ? "Введите не менее 6 символов" : null,
      });
      if (invalid) return;
      if (!legalAccepted) {
        setError("Подтвердите согласие с документами сервиса");
        return;
      }
      if (isBusiness && (lookupState !== "success" || !company || company.inn !== normalizeInn(inn))) {
        setError("Укажите действующий ИНН и дождитесь проверки");
        return;
      }
    } else if (
      loginMethod === "email" &&
      report({ email: emailError(email), password: !password ? "Введите пароль" : null })
    ) {
      return;
    }

    setSending(true);

    try {
      if (mode === "register") {
        await register({
          email,
          password,
          displayName: isBusiness ? displayName : individualNameFields(displayName).displayName,
          accountType,
          companyInn: isBusiness ? normalizeInn(inn) : undefined,
          city,
          phone: normalizePhoneForStorage(phone),
        });
      } else {
        if (loginMethod === "phone" && loginPhone.length !== 10)
          throw new Error("Введите номер телефона полностью");
        await login(loginMethod === "phone" ? `+7${loginPhone}` : email, password, rememberMe, loginMethod);
      }

      router.replace(authDestination(window.location.search));
    } catch (submitError) {
      if (mfa.capture(submitError)) {
        setPassword("");
        return;
      }
      const code = String((submitError as { code?: string })?.code || "");
      const message = cleanMessage(readableAuthError(submitError));
      if (mode === "register") {
        const field = (
          {
            "auth/email-already-in-use": "email",
            "auth/invalid-email": "email",
            "registration/invalid-email": "email",
            "registration/invalid-phone": "phone",
            "auth/phone-number-already-in-use": "phone",
            "auth/invalid-phone-number": "phone",
            "registration/invalid-city": "city",
            "auth/weak-password": "password",
            "registration/invalid-name": "displayName",
          } as Record<string, string>
        )[code];
        if (field) {
          report({ [field]: message });
          return;
        }
      }
      setError(message);
    } finally {
      setSending(false);
    }
  }

  async function handlePasswordReset() {
    const cleanEmail = email.trim();
    setError("");
    setResetSent(false);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(cleanEmail)) {
      setError("Введите корректную электронную почту, к которой привязан аккаунт.");
      return;
    }

    setResetSending(true);
    try {
      await resetPassword(cleanEmail);
      setResetSent(true);
    } catch (resetError) {
      const code =
        typeof resetError === "object" && resetError && "code" in resetError
          ? String((resetError as { code?: unknown }).code || "")
          : "";

      // Не раскрываем, зарегистрирована ли почта: это защищает аккаунты от перебора.
      if (code.includes("user-not-found")) {
        setResetSent(true);
      } else if (code.includes("too-many-requests")) {
        setError("Слишком много запросов. Подождите немного и попробуйте снова.");
      } else if (code === "security/mail-unavailable") {
        setError(
          "Восстановление по почте временно недоступно. Попробуйте позже или напишите на strova-help@mail.ru.",
        );
      } else if (code.includes("network-request-failed") || code === "security/network") {
        setError("Нет соединения с сервером. Проверьте интернет и попробуйте снова.");
      } else if (code.includes("invalid-email")) {
        setError("Введите корректную электронную почту.");
      } else {
        setError("Не удалось отправить письмо. Попробуйте ещё раз немного позже.");
      }
    } finally {
      setResetSending(false);
    }
  }

  const registrationBlocked = mode === "register" && isBusiness && lookupState === "loading";
  const phoneLoginBlocked = mode === "login" && loginMethod === "phone" && (loginPhone.length !== 10 || !password);

  if (mfa.resolver)
    return (
      <main className="app-page px-4 py-8">
        <MfaChallenge
          value={mfa}
          onConfirm={() =>
            void mfa.confirm(() => {
              router.replace(authDestination(window.location.search));
            })
          }
        />
      </main>
    );

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#f4f7fc] px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
      <div className="relative mx-auto flex min-h-[calc(100vh-40px)] max-w-7xl flex-col">
        <header className="auth-reveal flex flex-wrap items-center justify-between gap-4 rounded-[24px] border border-white/80 bg-white/80 px-4 py-3 shadow-sm shadow-slate-900/5 backdrop-blur-xl sm:px-5">
          <Link
            href="/"
            className="group inline-flex items-center gap-3 rounded-2xl transition duration-300 hover:translate-x-0.5"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0057ff] text-white shadow-lg shadow-blue-600/20 transition duration-300 group-hover:-rotate-3 group-hover:scale-105">
              <HardHat size={25} strokeWidth={2.8} />
            </span>

            <span>
              <span className="block text-xl font-black tracking-[-0.03em] text-slate-950 sm:text-2xl">Строва</span>
              <span className="block text-xs font-bold text-slate-400 sm:text-sm">
                Всё для стройки в одном месте
              </span>
            </span>
          </Link>

          <Link
            href="/"
            className="group inline-flex min-h-11 items-center gap-2 rounded-2xl bg-slate-100 px-4 text-sm font-black text-slate-700 transition duration-300 hover:-translate-y-0.5 hover:bg-blue-50 hover:text-[#0057ff] active:scale-[0.97]"
          >
            <ArrowLeft size={17} className="transition duration-300 group-hover:-translate-x-1" />
            На главную
          </Link>
        </header>

        <section className="flex flex-1 items-center justify-center py-7 sm:py-10">
          <div className="auth-card auth-reveal w-full max-w-3xl rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="px-5 pt-6 sm:px-9 sm:pt-8">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
                {mode === "register" ? "Создайте аккаунт" : "Войдите в аккаунт"}
              </h1>
              {continuation && <p className="mt-2 text-sm font-medium text-slate-600">{continuation}</p>}
            </div>

            <form ref={form} noValidate onSubmit={handleSubmit} className="px-5 py-6 sm:px-9 sm:py-8">
              <div className="grid grid-cols-2 rounded-[22px] bg-slate-100 p-1.5">
                {(["register", "login"] as const).map((item) => (
                  <button
                    key={item}
                    aria-pressed={mode === item}
                    type="button"
                    onClick={() => {
                      setMode(item);
                      report({});
                      setError("");
                      setResetSent(false);
                    }}
                    className={`rounded-[17px] px-4 py-3.5 text-sm font-black transition duration-300 hover:-translate-y-0.5 active:scale-[0.98] sm:text-base ${
                      mode === item
                        ? "bg-[#0057ff] text-white shadow-lg shadow-blue-600/20"
                        : "text-slate-500 hover:bg-white/70 hover:text-slate-800"
                    }`}
                  >
                    {item === "register" ? "Регистрация" : "Вход"}
                  </button>
                ))}
              </div>

              {mode === "login" ? (
                <div className="mt-4 grid grid-cols-2 rounded-[20px] border border-blue-100 bg-blue-50/55 p-1.5">
                  {(
                    [
                      { id: "email", label: "По почте", Icon: Mail },
                      { id: "phone", label: "По телефону", Icon: Phone },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      aria-pressed={loginMethod === id}
                      type="button"
                      onClick={() => {
                        setLoginMethod(id);
                        report({});
                        setError("");
                        setResetSent(false);
                      }}
                      className={`flex items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm font-black transition duration-300 active:scale-[0.98] ${
                        loginMethod === id
                          ? "bg-white text-[#0057ff] shadow-md shadow-blue-900/8 ring-1 ring-blue-100"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      <Icon size={18} />
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="mt-6 space-y-4">
                {mode === "register" ? (
                  <>
                    <div className="relative">
                      <UserRound className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
                      <input
                        className="input w-full"
                        style={{ paddingLeft: "58px" }}
                        autoComplete="name"
                        placeholder={isBusiness ? "Имя представителя" : "Имя и фамилия"}
                        autoCapitalize="words"
                        aria-label={isBusiness ? "Имя представителя" : "Имя и фамилия"}
                        {...fieldProps("displayName", errors.displayName)}
                        aria-describedby={
                          errors.displayName ? "displayName-error" : isBusiness ? undefined : "full-name-help"
                        }
                        value={displayName}
                        onChange={(event) => {
                          setDisplayName(event.target.value);
                          clear("displayName");
                        }}
                        required
                      />
                    </div>
                    <FieldError name="displayName" message={errors.displayName} />
                    {!isBusiness && !errors.displayName && (
                      <p id="full-name-help" className="text-xs leading-5 text-slate-600">
                        Введите имя и фамилию кириллицей, например Иван Петров
                      </p>
                    )}

                    <div className="grid gap-3 sm:grid-cols-3">
                      {[
                        { value: "individual", label: "Физлицо" },
                        { value: "ip", label: "ИП" },
                        { value: "ooo", label: "ООО" },
                      ].map((item) => (
                        <button
                          key={item.value}
                          aria-pressed={accountType === item.value}
                          type="button"
                          onClick={() => selectAccountType(item.value as AccountType)}
                          className={`group rounded-2xl border px-4 py-4 font-black transition duration-300 hover:-translate-y-1 active:scale-[0.98] ${
                            accountType === item.value
                              ? "border-[#0057ff] bg-blue-50 text-[#0057ff] shadow-md shadow-blue-600/10"
                              : "border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50/40"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2">
                            {item.value === "individual" ? <UserRound size={17} /> : <Building2 size={17} />}
                            {item.label}
                          </span>
                        </button>
                      ))}
                    </div>

                    {isBusiness && innLength ? (
                      <div className="space-y-3 rounded-[26px] border border-blue-100 bg-blue-50/35 p-4 sm:p-5">
                        <div className="relative">
                          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
                          <input
                            className="input w-full pr-14"
                            style={{ paddingLeft: "58px" }}
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={innLength}
                            placeholder={`ИНН ${accountType === "ip" ? "ИП" : "ООО"}, ${innLength} цифр`}
                            value={inn}
                            onChange={(event) => setInn(normalizeInn(event.target.value))}
                            required
                          />

                          {lookupState === "loading" ? (
                            <Loader2
                              className="absolute right-4 top-1/2 -translate-y-1/2 animate-spin text-[#0057ff]"
                              size={21}
                            />
                          ) : null}
                        </div>

                        {lookupState === "idle" && inn.length > 0 && inn.length < innLength ? (
                          <p className="px-1 text-sm font-bold text-slate-500">
                            Осталось ввести: {innLength - inn.length}
                          </p>
                        ) : null}

                        {lookupState === "error" && lookupError ? (
                          <p className="rounded-2xl bg-red-50 p-4 text-sm font-black text-red-600 ring-1 ring-red-100">
                            {cleanMessage(lookupError)}
                          </p>
                        ) : null}

                        {lookupState === "success" && company ? (
                          <div className="company-result-enter rounded-[24px] border border-emerald-200 bg-white p-4 shadow-sm sm:p-5">
                            <div className="flex items-start gap-4">
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-lg shadow-emerald-500/20">
                                <BadgeCheck size={25} />
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="text-lg font-black text-slate-950">{company.shortName}</p>
                                  <span className="rounded-full bg-emerald-500 px-3 py-1 text-xs font-black text-white">
                                    Действующая
                                  </span>
                                </div>

                                <p className="mt-1 text-sm font-bold leading-6 text-slate-600">
                                  {company.officialName}
                                </p>

                                <div className="mt-3 flex flex-wrap gap-2 text-xs font-black text-slate-600">
                                  <span className="rounded-full bg-slate-50 px-3 py-1.5 ring-1 ring-slate-100">
                                    ИНН {company.inn}
                                  </span>
                                  <span className="rounded-full bg-slate-50 px-3 py-1.5 ring-1 ring-slate-100">
                                    ОГРН {company.ogrn}
                                  </span>
                                  {company.kpp ? (
                                    <span className="rounded-full bg-slate-50 px-3 py-1.5 ring-1 ring-slate-100">
                                      КПП {company.kpp}
                                    </span>
                                  ) : null}
                                </div>

                                {company.legalAddress ? (
                                  <p className="mt-3 text-sm leading-6 text-slate-500">{company.legalAddress}</p>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        ) : null}

                        <div className="flex gap-3 rounded-2xl bg-white p-4 text-sm font-bold leading-6 text-[#0046cc] ring-1 ring-blue-100">
                          <ShieldCheck className="mt-0.5 shrink-0" size={20} />
                          <p>
                            По ИНН мы проверим реквизиты компании
                            <br />
                            За отметкой «Проверен» можно обратиться из профиля после регистрации
                          </p>
                        </div>
                      </div>
                    ) : null}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <CityInput
                        value={city}
                        error={errors.city}
                        required
                        onChange={(value) => {
                          setCity(value);
                          clear("city");
                        }}
                      />
                      <div>
                        <div className="relative">
                          <Phone
                            aria-hidden
                            className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                            size={20}
                          />
                          <input
                            {...fieldProps("phone", errors.phone)}
                            type="tel"
                            className="input w-full"
                            style={{ paddingLeft: 48 }}
                            inputMode="tel"
                            autoComplete="tel"
                            aria-label="Телефон"
                            placeholder="+7 (999) 123-45-67"
                            value={phone}
                            onChange={(event) => {
                              setPhone(formatRussianPhoneInput(event.target.value));
                              clear("phone");
                            }}
                            required
                          />
                        </div>
                        <FieldError name="phone" message={errors.phone} />
                      </div>
                    </div>
                  </>
                ) : null}

                {mode === "register" || loginMethod === "email" ? (
                  <div className={`grid gap-4 ${mode === "register" ? "sm:grid-cols-2" : ""}`}>
                    <div>
                      <div className="relative">
                        <Mail
                          aria-hidden
                          className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                          size={20}
                        />
                        <input
                          {...fieldProps("email", errors.email)}
                          type="email"
                          autoComplete="email"
                          className="input w-full"
                          style={{ paddingLeft: 48 }}
                          placeholder="Электронная почта"
                          aria-label="Электронная почта"
                          value={email}
                          onChange={(event) => {
                            setEmail(event.target.value);
                            clear("email");
                            setResetSent(false);
                          }}
                          required
                        />
                      </div>
                      <FieldError name="email" message={errors.email} />
                    </div>
                    <div>
                      <div className="relative">
                        <Lock
                          aria-hidden
                          className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                          size={20}
                        />
                        <input
                          {...fieldProps("password", errors.password)}
                          type="password"
                          className="input w-full"
                          style={{ paddingLeft: 48 }}
                          autoComplete={mode === "register" ? "new-password" : "current-password"}
                          placeholder={mode === "register" ? "Пароль от 6 символов" : "Пароль"}
                          aria-label="Пароль"
                          value={password}
                          onChange={(event) => {
                            setPassword(event.target.value);
                            clear("password");
                          }}
                          required
                        />
                      </div>
                      <FieldError name="password" message={errors.password} />
                    </div>
                  </div>
                ) : (
                  <div className="phone-login-enter space-y-4 rounded-[26px] border border-blue-100 bg-blue-50/35 p-4 sm:p-5">
                    <div>
                      <label className="mb-2 block text-sm font-black text-slate-700">Номер телефона</label>
                      <div className="flex h-[58px] items-center overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition focus-within:border-[#0057ff] focus-within:ring-4 focus-within:ring-blue-100">
                        <span className="flex h-full items-center border-r border-slate-200 bg-slate-50 px-4 text-base font-black text-[#0057ff]">
                          +7
                        </span>
                        <input
                          className="h-full min-w-0 flex-1 bg-transparent px-4 font-black text-slate-950 outline-none placeholder:font-bold placeholder:text-slate-400"
                          inputMode="tel"
                          autoComplete="tel"
                          placeholder="(999) 123-45-67"
                          value={formatRussianPhone(loginPhone)}
                          onChange={(event) => {
                            setLoginPhone(normalizeRussianPhone(event.target.value));
                            setError("");
                          }}
                          required
                        />
                      </div>
                    </div>

                    <div className="relative">
                      <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
                      <input
                        className="input w-full"
                        style={{ paddingLeft: "58px" }}
                        type="password"
                        autoComplete="current-password"
                        placeholder="Пароль аккаунта"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        required
                      />
                    </div>
                  </div>
                )}
              </div>

              {mode === "login" && loginMethod === "email" ? (
                <div className="mt-4 overflow-hidden rounded-[22px] border border-blue-100 bg-gradient-to-r from-blue-50/80 to-white p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[#0057ff] shadow-sm ring-1 ring-blue-100">
                        <KeyRound size={21} strokeWidth={2.6} />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-black text-slate-900">Забыли пароль?</p>
                        <p className="mt-0.5 text-xs font-bold leading-5 text-slate-500">
                          Отправим ссылку для смены пароля на указанную почту
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      disabled={resetSending}
                      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-white px-4 text-sm font-black text-[#0057ff] shadow-sm ring-1 ring-blue-100 transition duration-300 hover:-translate-y-0.5 hover:bg-[#0057ff] hover:text-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {resetSending ? <Loader2 className="animate-spin" size={17} /> : null}
                      {resetSending ? "Отправляем" : "Восстановить"}
                    </button>
                  </div>

                  {resetSent ? (
                    <div className="company-result-enter mt-3 flex items-start gap-2 rounded-2xl bg-emerald-50 px-3.5 py-3 text-xs font-bold leading-5 text-emerald-700 ring-1 ring-emerald-100">
                      <CheckCircle2 className="mt-0.5 shrink-0" size={17} />
                      <span>
                        Если почта привязана к аккаунту, на неё придёт письмо от Стровы
                        <br />
                        Проверьте также папку «Спам»
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {mode === "login" ? (
                <button
                  type="button"
                  onClick={() => setRememberMe((current) => !current)}
                  className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-slate-50 p-4 text-left ring-1 ring-slate-100 transition duration-300 hover:bg-blue-50/60"
                  aria-pressed={rememberMe}
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition ${rememberMe ? "border-[#0057ff] bg-[#0057ff] text-white" : "border-slate-300 bg-white"}`}
                  >
                    {rememberMe ? <Check size={15} strokeWidth={3} /> : null}
                  </span>
                  <span>
                    <span className="block text-sm font-black text-slate-800">Запомнить меня</span>
                    <span className="mt-0.5 block text-xs font-bold text-slate-500">
                      Оставаться в аккаунте на этом устройстве
                    </span>
                  </span>
                </button>
              ) : null}

              {error ? (
                <p className="mt-5 rounded-2xl bg-red-50 p-4 text-sm font-black text-red-600 ring-1 ring-red-100">
                  {cleanMessage(error)}
                </p>
              ) : null}

              <button
                disabled={sending || registrationBlocked || phoneLoginBlocked}
                className="group mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0057ff] px-5 py-4 text-base font-black text-white shadow-lg shadow-blue-600/20 transition duration-300 hover:-translate-y-1 hover:bg-[#004de6] hover:shadow-[0_18px_40px_rgba(0,87,255,0.28)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 sm:text-lg"
              >
                {sending ? <Loader2 className="animate-spin" size={21} /> : null}
                {sending ? "Подождите" : mode === "register" ? "Создать аккаунт" : "Войти"}
              </button>

              {mode === "register" ? (
                <div className="mt-5 flex items-start gap-3 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-100">
                  <button
                    type="button"
                    onClick={() => setLegalAccepted((current) => !current)}
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition ${legalAccepted ? "border-[#0057ff] bg-[#0057ff] text-white" : "border-slate-300 bg-white"}`}
                    aria-label="Принимаю условия сервиса"
                    aria-pressed={legalAccepted}
                  >
                    {legalAccepted ? <Check size={15} strokeWidth={3} /> : null}
                  </button>
                  <p className="text-xs font-bold leading-5 text-slate-500">
                    Я принимаю{" "}
                    <Link href="/terms" className="text-[#0057ff] underline">
                      Пользовательское соглашение
                    </Link>
                    ,{" "}
                    <Link href="/platform-rules" className="text-[#0057ff] underline">
                      Правила платформы
                    </Link>
                    ,{" "}
                    <Link href="/publication-rules" className="text-[#0057ff] underline">
                      Правила публикации
                    </Link>{" "}
                    и ознакомился с{" "}
                    <Link href="/privacy" className="text-[#0057ff] underline">
                      Политикой конфиденциальности
                    </Link>
                  </p>
                </div>
              ) : null}
            </form>
          </div>
        </section>
      </div>

      <style jsx global>{`
        @keyframes authReveal {
          from {
            opacity: 0;
            transform: translateY(18px) scale(0.99);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        @keyframes companyResultIn {
          from {
            opacity: 0;
            transform: translateY(10px) scale(0.985);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        .auth-reveal {
          animation: authReveal 520ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        .auth-card {
          animation-delay: 80ms;
        }

        .company-result-enter {
          animation: companyResultIn 320ms ease-out both;
        }

        .phone-login-enter {
          animation: companyResultIn 300ms ease-out both;
        }

        @media (prefers-reduced-motion: reduce) {
          .auth-reveal,
          .company-result-enter,
          .phone-login-enter {
            animation: none !important;
          }
        }
      `}</style>
    </main>
  );
}
