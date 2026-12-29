"use client";

import { useId } from "react";
import { Banknote, Check, Landmark } from "lucide-react";
import {
  PAYMENT_FILTERS,
  type PaymentFilter,
  PUBLICATION_PAYMENT_OPTIONS,
  publicationPaymentMethods,
  publicationPaymentLabel,
  type PublicationPaymentMethod,
} from "@/lib/payment-methods";

export default function PaymentMethods({
  value,
  onChange,
  disabled = false,
  error,
}: {
  value: unknown;
  onChange: (value: PublicationPaymentMethod[]) => void;
  disabled?: boolean;
  error?: string | null;
}) {
  const id = useId();
  const methods = publicationPaymentMethods(value);
  return (
    <fieldset
      tabIndex={-1}
      aria-invalid={Boolean(error)}
      disabled={disabled}
      aria-describedby={error ? id + "-error" : undefined}
    >
      <legend className="mb-3 text-base font-black text-gray-950">Способ оплаты</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {PUBLICATION_PAYMENT_OPTIONS.map((option) => {
          const selected = methods.includes(option.value);
          const Icon = option.value === "bank_account" ? Landmark : Banknote;
          return (
            <label
              key={option.value}
              className={`relative flex min-h-[118px] cursor-pointer items-start gap-3 rounded-[22px] border p-4 transition duration-200 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-[#0057ff] ${selected ? "border-[#0057ff] bg-[#0057ff] text-white shadow-lg shadow-blue-600/15" : "border-blue-100 bg-white text-gray-950 hover:border-blue-300 hover:shadow-md"} ${disabled ? "cursor-wait opacity-60" : ""}`}
            >
              <input
                id={id + option.value}
                type="radio"
                name={id}
                value={option.value}
                checked={selected}
                onChange={() => onChange([option.value])}
                className="sr-only"
                aria-label={option.label}
              />
              <span
                className={`flex size-10 shrink-0 items-center justify-center rounded-2xl ${selected ? "bg-white text-[#0057ff]" : "bg-blue-50 text-[#0057ff]"}`}
              >
                <Icon size={21} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-black leading-5">{option.label}</span>
                <span
                  className={`mt-1 block text-xs font-medium leading-5 ${selected ? "text-blue-100" : "text-gray-500"}`}
                >
                  {option.description}
                </span>
              </span>
              {selected && <Check size={17} className="shrink-0" strokeWidth={3} aria-hidden />}
            </label>
          );
        })}
      </div>
      {error && (
        <p id={id + "-error"} role="alert" className="mt-2 text-sm font-semibold text-red-600">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function PaymentMethodLabel({ methods }: { methods: unknown }) {
  const label = publicationPaymentLabel(methods);
  if (!label) return null;
  const Icon = publicationPaymentMethods(methods)[0] === "bank_account" ? Landmark : Banknote;
  return (
    <span className="my-1 mr-1 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-blue-50 px-2 py-1 text-left text-xs font-bold leading-4 text-blue-800">
      <Icon size={14} className="shrink-0" aria-hidden />
      {label}
    </span>
  );
}

export function PaymentMethodFilter({
  value,
  onChange,
}: {
  value: PaymentFilter;
  onChange: (choice: PaymentFilter) => void;
}) {
  return (
    <fieldset className="my-3 min-w-0">
      <legend className="mb-2 text-sm font-bold text-slate-900">Способ оплаты</legend>
      <div className="flex flex-wrap gap-2">
        {PAYMENT_FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className="min-h-11 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-left text-sm font-bold text-slate-800 transition hover:border-blue-300 focus-visible:outline-blue-600 aria-pressed:border-[#0057ff] aria-pressed:bg-[#0057ff] aria-pressed:text-white"
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
