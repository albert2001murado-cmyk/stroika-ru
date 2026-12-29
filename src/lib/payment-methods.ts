export type PublicationPaymentMethod = "cash_or_transfer" | "bank_account";
export type PaymentFilter = PublicationPaymentMethod | "";

export const PUBLICATION_PAYMENT_OPTIONS = [
  {
    value: "cash_or_transfer",
    label: "Наличка / перевод",
    description: "Наличными или переводом по договорённости",
  },
  {
    value: "bank_account",
    label: "Оплата по расчётному счёту",
    description: "Безналичная оплата по реквизитам получателя",
  },
] as const;

export const PAYMENT_FILTERS = [{ value: "", label: "Любой способ" }, ...PUBLICATION_PAYMENT_OPTIONS] as const;

export function paymentFilterValue(input: unknown): PaymentFilter {
  return input === "cash_or_transfer" || input === "bank_account" ? input : "";
}

export function paymentMethodsError(value: unknown): string | null {
  if (value === undefined) return null;
  if (
    Array.isArray(value) &&
    (value.length === 0 ||
      (value.length === 1 && ["cash", "transfer", "cash_or_transfer", "bank_account"].includes(value[0])) ||
      (value.length === 2 && value.includes("cash") && value.includes("transfer")))
  )
    return null;
  return "Выберите один из предложенных способов оплаты";
}

// Legacy records can contain individual cash/transfer flags or a single stored code.
// No label is inferred from VAT, bank details, profile type or a missing field.
export function publicationPaymentMethods(input: unknown): PublicationPaymentMethod[] {
  const record = input as { paymentMethods?: unknown; paymentMethod?: unknown } | null;
  const raw =
    Array.isArray(input) || typeof input === "string" ? input : (record?.paymentMethods ?? record?.paymentMethod);
  if (raw == null) return [];
  const values = Array.isArray(raw) ? raw : [raw];
  if (paymentMethodsError(values)) return [];
  if (values.includes("bank_account")) return ["bank_account"];
  if (values.some((item) => item === "cash_or_transfer" || item === "cash" || item === "transfer"))
    return ["cash_or_transfer"];
  return [];
}

export function publicationPaymentLabel(input: unknown) {
  const [method] = publicationPaymentMethods(input);
  return PUBLICATION_PAYMENT_OPTIONS.find((option) => option.value === method)?.label ?? "";
}

export function matchesPaymentMethod(input: unknown, filter: PaymentFilter = "") {
  return !filter || publicationPaymentMethods(input)[0] === filter;
}
