import { paymentMethodsError } from "./payment-methods";
import { cityError } from "./contact-validation";
import { russianPhoneError } from "./phone";

export type PublicationKind = "listing" | "request";
type Fields = Record<string, unknown>;
type Problems = Record<string, string | null>;

const clean = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// Keep the input unchanged while editing. Parse only after validation, including decimal commas.
export function optionalNumber(value: unknown): number | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  if (typeof value === "number") return value;
  if (typeof value !== "string") return NaN;
  const text = value.trim().replace(",", ".");
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN;
}

function amountError(value: number | null, positive = false) {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0) return "Введите число без знака минус";
  if (positive && !value) return "Укажите объём больше нуля";
  return value > 1e12 ? "Допустимое значение до 1 000 000 000 000" : null;
}

export function publicationIssues(kind: PublicationKind, fields: Fields): Problems {
  const title = clean(fields.title),
    description = clean(fields.description);
  const issues: Problems = {
    category: clean(fields.category) ? null : "Выберите категорию",
    subcategory: clean(fields.subcategory) ? null : "Выберите подкатегорию",
    title:
      title.length < 5
        ? "Введите название длиной от 5 символов"
        : title.length > 160
          ? "Сократите название до 160 символов"
          : null,
    description:
      description.length < 20
        ? "Добавьте описание длиной от 20 символов"
        : description.length > 6000
          ? "Сократите описание до 6000 символов"
          : null,
    paymentMethods: paymentMethodsError(fields.paymentMethods),
    city: cityError(fields.city),
    phone: russianPhoneError(fields.phone),
  };
  if (kind === "request") {
    const from = optionalNumber(fields.budgetFrom),
      to = optionalNumber(fields.budgetTo);
    issues.budgetFrom = amountError(from);
    issues.budgetTo = amountError(to);
    if (!issues.budgetFrom && !issues.budgetTo && from !== null && to !== null && from > to) {
      issues.budgetTo = "Верхняя граница бюджета меньше нижней";
    }
  } else {
    issues.priceFrom = amountError(optionalNumber(fields.priceFrom));
    issues.minimumWorkAmount = amountError(optionalNumber(fields.minimumWorkAmount), true);
  }
  return issues;
}
