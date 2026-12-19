import { containsExplicitAdultText, containsProhibitedLanguage } from "./content-language-policy";
import { reviewProbe, reviewTextError } from "./review-text";

export const REVIEW_POLICY_VERSION = "review-2026-12-19.1";
const PHONE = /(?:\+?7|8)[\s()\-]*\d{3}[\s()\-]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}/u;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/u;
const URL = /(?:https?\s*:\s*\/|www\s*\.|(?:^|[\s(/])(?:[\p{L}\d-]+\.)+(?:ru|рф|com|net|org|io|me|pro|app|online|su|site|biz|info)(?=$|[^\p{L}\d-]))/iu;
type Decision = { decision: "approved" | "rejected"; code: string; reason: string };

export function reviewDecision(data: Record<string, unknown>): Decision {
  const rating = data.rating;
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { decision: "rejected", code: "invalid-rating", reason: "Укажите целую оценку от 1 до 5." };
  }
  const error = reviewTextError(data.text);
  if (error) return { decision: "rejected", code: "invalid-review-text", reason: error };
  const text = reviewProbe(data.text as string);
  if (containsProhibitedLanguage(text)) {
    return { decision: "rejected", code: "profanity-in-review", reason: "Удалите оскорбления и нецензурную лексику." };
  }
  if (containsExplicitAdultText(text)) {
    return { decision: "rejected", code: "explicit-review", reason: "Контент для взрослых и интимные услуги запрещены в Строве." };
  }
  if (PHONE.test(text) || EMAIL.test(text) || URL.test(text)) {
    return { decision: "rejected", code: "contacts-in-review", reason: "Удалите из отзыва телефон, почту или ссылку." };
  }
  return { decision: "approved", code: "", reason: "" };
}

// Keep legitimate pre-moderation records. Never make an unreviewed new entry public.
export function visibleReview(data: Record<string, unknown> | null | undefined): boolean {
  if (!data || ![undefined, null, "", "approved"].includes(data.moderationStatus as string)) return false;
  if (!Number.isInteger(data.rating) || Number(data.rating) < 1 || Number(data.rating) > 5) return false;
  if (data.authorId && (data.authorId === data.targetUserId || data.authorId === data.listingAuthorId)) return false;
  // Do not run costly linguistic analysis on each list render.
  return !reviewTextError(data.text);
}
