import { reviewTextError } from "./review-text";
import { isPublicationExpired } from "./publication-lifetime";

export type PublicationModerationStatus =
  | "pending"
  | "manual_review"
  | "approved"
  | "rejected";

export function isPublicationModerationApproved(item: { moderationStatus?: unknown } | null | undefined) {
  if (!item) return false;
  const status = String(item.moderationStatus || "");
  return status === "" || status === "approved";
}

export function isPublicationApproved(source: unknown) {
  if (!source || typeof source !== "object") return false;
  const item = source as Record<string, unknown>;
  return !item.deleted && !item.isDeleted && !item.hidden && !item.isHidden && !item.archived && item.isActive !== false &&
    !["closed", "inactive", "archived", "deleted", "canceled", "cancelled", "completed", "paused"].includes(String(item.status || "")) &&
    isPublicationModerationApproved({ moderationStatus: item.moderationStatus }) && !isPublicationExpired(item);
}

export function isReviewApproved(item: unknown) {
  if (!item || typeof item !== "object") return false;
  const data = item as Record<string, unknown>;
  const status = data.moderationStatus;
  if (status != null && status !== "" && status !== "approved") return false;
  if (data.authorId && (data.authorId === data.targetUserId || data.authorId === data.listingAuthorId)) return false;
  return Number.isInteger(data.rating) && Number(data.rating) >= 1 && Number(data.rating) <= 5 && !reviewTextError(data.text);
}

export function moderationLabel(status?: unknown) {
  if (status === "payment_required") return "Объявление приостановлено";
  if (status === "pending") return "На модерации";
  if (status === "manual_review") return "Дополнительная проверка";
  if (status === "rejected") return "Нужно исправить";
  return "Опубликовано";
}
