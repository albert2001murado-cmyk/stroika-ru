"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { CatalogPathValue } from "@/data/catalogForm";
import { cityError } from "@/lib/contact-validation";
import { formatRussianPhoneInput } from "@/lib/phone";
import { checkCatalogConsistency } from "@/lib/catalogConsistency";
import { publicationIssues, type PublicationKind } from "@/lib/publication-validation";
import { cleanMessage, FieldError, fieldProps, useFormFeedback } from "./FormFeedback";
import PublicationLocationPicker, { type PublicationLocation } from "./PublicationLocationPicker";

export function usePublicationForm(profile?: { city?: string; phone?: string } | null) {
  const feedback = useFormFeedback();
  const { clear, report } = feedback;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [cityEdit, editCity] = useState<string | null>(null);
  const [phoneEdit, editPhone] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [pickedLocation, setPickedLocation] = useState<PublicationLocation | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [error, setError] = useState("");
  // Only an untouched field follows the profile, including if it finishes loading late.
  const city = cityEdit ?? (cityError(profile?.city) ? "" : profile?.city?.trim() || "");
  const phone = phoneEdit ?? formatRussianPhoneInput(profile?.phone);

  function invalid(kind: PublicationKind, path: CatalogPathValue, options: Record<string, unknown>) {
    setError("");
    const fields = { ...path, ...options, title, description, phone, city };
    const issues = publicationIssues(kind, fields);
    if (!issues.category && !issues.subcategory && !issues.title && !issues.description) {
      const issue = checkCatalogConsistency(fields);
      if (issue) {
        const field =
          issue.code === "text-catalog-mismatch"
            ? issue.message.startsWith("Описание")
              ? "description"
              : "title"
            : issue.code === "catalog-section-mismatch"
              ? "title"
              : "subcategory";
        issues[field] = issue.message;
      }
    }
    return report(issues);
  }
  function submitError(reason: unknown) {
    const code = (reason as { code?: string })?.code || "";
    const message = reason instanceof Error ? cleanMessage(reason.message) : "Не удалось отправить данные";
    const field = code.startsWith("field-")
      ? code.slice(6)
      : ["equipment-duplicate", "invalid-catalog"].includes(code)
        ? "subcategory"
        : code === "duplicate-publication"
          ? "title"
          : "";
    if (field) report({ [field]: message });
    else setError(message);
  }
  return {
    ...feedback,
    title,
    setTitle,
    description,
    setDescription,
    city,
    phone,
    address,
    setAddress,
    setCity(value: string) {
      editCity(value);
      clear("city");
    },
    setPhone(value: string) {
      editPhone(formatRussianPhoneInput(value));
      clear("phone");
    },
    pickedLocation,
    setPickedLocation,
    locationBusy,
    setLocationBusy,
    error,
    setError,
    invalid,
    submitError,
  };
}

type Form = ReturnType<typeof usePublicationForm>;
export function PublicationFields({ data, request = false }: { data: Form; request?: boolean }) {
  const { title, description, errors, clear } = data;
  return (
    <>
      <div>
        <label className="mb-2 block text-sm font-bold" htmlFor="title">
          {request ? "Название задачи" : "Название объявления"} *
        </label>
        <input
          {...fieldProps("title", errors.title)}
          required
          id="title"
          className="input w-full"
          placeholder={request ? "Что нужно сделать" : "Что вы предлагаете"}
          value={title}
          onChange={(event) => {
            data.setTitle(event.target.value);
            clear("title");
          }}
        />
        <FieldError name="title" message={errors.title} />
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <label className="text-sm font-bold" htmlFor="description">
            Описание *
          </label>
          <span className="text-xs text-slate-500">{description.trim().length} / 6000</span>
        </div>
        <textarea
          {...fieldProps("description", errors.description)}
          required
          id="description"
          rows={4}
          className="input w-full resize-y"
          placeholder={
            request ? "Опишите задачу, объём работы и пожелания" : "Расскажите, что предлагаете и на каких условиях"
          }
          value={description}
          onChange={(event) => {
            data.setDescription(event.target.value);
            clear("description");
          }}
        />
        <FieldError name="description" message={errors.description} />
      </div>
      <section className="space-y-4 border-t border-slate-100 pt-5">
        <div>
          <h2 className="text-lg font-bold">Контакты</h2>
          <p className="mt-1 text-sm text-slate-500">
            {request
              ? "Укажите контакты для этой заявки, в профиле они не изменятся"
              : "Укажите контакты для этого объявления, в профиле они не изменятся"}
          </p>
        </div>
        <div className="sm:max-w-xs">
          <label htmlFor="phone" className="mb-2 block text-sm font-bold">
            Телефон *
          </label>
          <input
            {...fieldProps("phone", errors.phone)}
            id="phone"
            className="input w-full"
            type="tel"
            required
            placeholder="+7 (999) 123-45-67"
            value={data.phone}
            onChange={(event) => data.setPhone(event.target.value)}
          />
          <FieldError name="phone" message={errors.phone} />
        </div>
        <PublicationLocationPicker
          city={data.city}
          cityError={errors.city}
          address={data.address}
          onCity={data.setCity}
          onAddress={data.setAddress}
          onLocation={data.setPickedLocation}
          onBusy={data.setLocationBusy}
        />
      </section>
    </>
  );
}

export function OptionsPanel({ children }: { children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-slate-200">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-4 font-bold [&::-webkit-details-marker]:hidden">
        Дополнительные параметры
        <ChevronDown aria-hidden size={18} className="transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-slate-100 p-4">{children}</div>
    </details>
  );
}

export function AmountField({
  data,
  name,
  label,
  value,
  onChange,
}: {
  data: Form;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const error = data.errors[name];
  return (
    <div className="min-w-0">
      <label className="mb-2 block text-sm font-bold" htmlFor={name}>
        {label}
      </label>
      <input
        {...fieldProps(name, error)}
        id={name}
        inputMode="decimal"
        className="input w-full"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          data.clear(name, ...(name.startsWith("budget") ? ["budgetTo"] : []));
        }}
      />
      <FieldError name={name} message={error} />
    </div>
  );
}

export function SubmissionError({ message }: { message: string }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) alert.current?.scrollIntoView({ block: "center" });
  }, [message]);
  if (!message) return null;
  return (
    <p
      role="alert"
      tabIndex={-1}
      className="rounded-xl bg-red-50 p-4 text-sm font-semibold text-red-800"
      ref={alert}
    >
      {cleanMessage(message)}
    </p>
  );
}
