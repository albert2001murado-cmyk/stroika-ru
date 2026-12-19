import { resolveReport } from "./feedback-server";
import { DatabaseError } from "./database/mutations";
import { planRatingChanges } from "./review-ratings";
import { REVIEW_POLICY_VERSION } from "./review-content-policy";
import { FieldPath, FieldValue } from "@/lib/database/admin-values";
import { getAdminAuth, getAdminDb } from "./firebase-admin";
import { hasModeratorClaim, isDocumentId } from "./security-policy";

export class ModerationConsoleError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const PUBLICATION_STATUSES = ["pending", "manual_review", "approved", "rejected"];
const REPORT_STATUSES = ["open", "in_progress", "resolved", "rejected"];
const COLLECTIONS = { listing: "listings", request: "customerRequests", report: "reports" } as const;
const text = (value: unknown, maximum = 500) => typeof value === "string" ? value.slice(0, maximum) : "";
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function time(value: unknown): number {
  const timestamp = value as { toMillis?: () => number } | undefined;
  if (typeof timestamp?.toMillis === "function") return timestamp.toMillis();
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function publication(id: string, kind: "listing" | "request", value: Record<string, unknown>) {
  return {
    id, kind, title: text(value.title, 120), description: text(value.description, 5000),
    category: text(value.category, 180), subcategory: text(value.subcategory, 180), city: text(value.city, 160),
    ownerId: text(kind === "listing" ? value.authorId : value.customerId, 128),
    ownerName: text(kind === "listing" ? value.authorName : value.customerName, 180),
    moderationStatus: text(value.moderationStatus, 30) || "approved",
    moderationReason: text(value.moderationReason, 11000),
    moderationFlags: Array.isArray(value.moderationFlags) ? value.moderationFlags.slice(0, 30).map(flag => {
      const item = object(flag);
      return { code: text(item.code, 80), field: text(item.field, 80), message: text(item.message, 1000) };
    }) : [],
    nextRetryAt: time(value.moderationNextRetryAt), updatedAt: time(value.updatedAt),
  };
}

function report(id: string, value: Record<string, unknown>) {
  return {
    id, reporterName: text(value.reporterName, 180), targetType: text(value.targetType, 30),
    targetId: text(value.targetId, 128), targetOwnerId: text(value.targetOwnerId, 128),
    targetTitle: text(value.targetTitle, 250), reason: text(value.reason, 1000), comment: text(value.comment, 3000),
    source: text(value.source, 30), status: text(value.status, 30) || "open",
    targetSnapshot: { text: text(object(value.targetSnapshot).text, 3000) }, createdAt: time(value.createdAt),
  };
}

export async function loadModerationConsolePage(input: { kind: string; status: string; after?: string; limit?: number }) {
  if (!(input.kind in COLLECTIONS) || !Object.hasOwn(COLLECTIONS, input.kind)) throw new ModerationConsoleError("Некорректный раздел модерации.");
  const kind = input.kind as keyof typeof COLLECTIONS;
  if (!(kind === "report" ? REPORT_STATUSES : PUBLICATION_STATUSES).includes(input.status)) throw new ModerationConsoleError("Некорректный статус.");
  if (input.after && !isDocumentId(input.after)) throw new ModerationConsoleError("Некорректная страница.");
  const limit = Math.max(1, Math.min(50, Math.floor(input.limit || 30)));
  const field = kind === "report" ? "status" : "moderationStatus";
  const legacyStatus = kind === "report" ? "open" : "approved";
  if (input.status === legacyStatus) {
    // Firestore cannot query missing fields. Keep old approved ads/open reports visible
    // with a bounded scan, without rewriting their stored moderation decisions.
    const items = [];
    let cursor = input.after || "", scanned = 0, hasMore = true;
    while (items.length <= limit && scanned < 300 && hasMore) {
      let query = getAdminDb().collection(COLLECTIONS[kind]).orderBy(FieldPath.documentId()).limit(50);
      if (cursor) query = query.startAfter(cursor);
      const snapshot = await query.get();
      hasMore = snapshot.size === 50;
      for (const document of snapshot.docs) {
        scanned++; cursor = document.id;
        const value = object(document.data());
        if ((value[field] || legacyStatus) === input.status) items.push(document);
        if (items.length > limit) break;
      }
    }
    const page = items.slice(0, limit);
    return {
      items: page.map(document => kind === "report" ? report(document.id, object(document.data())) : publication(document.id, kind, object(document.data()))),
      nextCursor: items.length > limit ? page.at(-1)!.id : hasMore ? cursor : "",
    };
  }
  let query = getAdminDb().collection(COLLECTIONS[kind]).where(field, "==", input.status).orderBy(FieldPath.documentId()).limit(limit + 1);
  if (input.after) query = query.startAfter(input.after);
  const snapshot = await query.get();
  const documents = snapshot.docs.slice(0, limit);
  return {
    items: documents.map(document => kind === "report" ? report(document.id, object(document.data())) : publication(document.id, kind, object(document.data()))),
    nextCursor: snapshot.size > limit ? documents.at(-1)!.id : "",
  };
}

async function verifiedTarget(data: Record<string, unknown>, read: Parameters<typeof resolveReport>[1]) {
  const changed = () => new ModerationConsoleError("Объект жалобы изменился или недоступен. Проверьте его заново.", 409);
  try {
    const target = await resolveReport(data, read);
    if (!data.targetOwnerId || data.targetOwnerId !== target.targetOwnerId) throw changed();
    if (target.targetSnapshot && target.targetSnapshot.text !== object(data.targetSnapshot).text) throw changed();
    return target;
  } catch (error) {
    if (error instanceof DatabaseError) throw changed();
    throw error;
  }
}

// The console route checks the current Firebase role and session. Re-read all
// mutable records inside the transaction before performing a moderation action.
export async function updateModerationReport(input: { reportId: string; action: string; status?: string }, actorId: string) {
  if (!isDocumentId(input.reportId)) throw new ModerationConsoleError("Некорректная жалоба.");
  const db = getAdminDb();
  const reference = db.collection("reports").doc(input.reportId);
  const { action } = input;
  if (!["report-status", "block-account", "hide-review"].includes(action)) throw new ModerationConsoleError("Некорректное действие.");
  if (action === "report-status" && !REPORT_STATUSES.includes(input.status || "")) throw new ModerationConsoleError("Некорректный статус жалобы.");
  let checkedOwner = "";
  if (action === "block-account") {
    const snapshot = await reference.get();
    if (!snapshot.exists) throw new ModerationConsoleError("Жалоба не найдена.", 404);
    const target = await verifiedTarget(object(snapshot.data()), async path => (await db.doc(path).get()).data());
    checkedOwner = target.targetOwnerId;
    if (checkedOwner === actorId) throw new ModerationConsoleError("Нельзя заблокировать свой аккаунт.", 409);
    const account = await getAdminAuth().getUser(checkedOwner);
    if (hasModeratorClaim(account.customClaims || {})) throw new ModerationConsoleError("Служебные аккаунты защищены от блокировки через жалобу.", 409);
  }
  await db.runTransaction(async tx => {
    const read = async (path: string) => (await tx.get(db.doc(path))).data();
    const moderator = await read("users/" + actorId);
    if (!moderator || moderator.moderationStatus === "blocked") throw new ModerationConsoleError("Нет доступа к модерации.", 403);
    const report = (await tx.get(reference)).data();
    if (!report) throw new ModerationConsoleError("Жалоба не найдена.", 404);
    if (!["open", "in_progress"].includes(report.status || "open")) throw new ModerationConsoleError("Жалоба уже рассмотрена. Обновите список.", 409);
    const now = FieldValue.serverTimestamp();
    let owner = "";
    if (action !== "report-status") {
      const target = await verifiedTarget(report, read);
      owner = target.targetOwnerId;
      if (action === "hide-review") {
        if (target.targetType !== "review") throw new ModerationConsoleError("Нужна жалоба на отзыв.", 409);
        const ref = db.collection("reviews").doc(target.targetId);
        const review = (await tx.get(ref)).data();
        if (!review) throw new ModerationConsoleError("Отзыв недоступен.", 409);
        const ratings = await planRatingChanges(db, tx, ref.id, review, null);
        tx.update(ref, { moderationStatus: "rejected", moderationStage: "complete", moderationProvider: "manual",
          moderationReason: "Отзыв скрыт после рассмотрения жалобы.", moderationReasonCode: "reported-review",
          moderationPolicyVersion: REVIEW_POLICY_VERSION, moderationReviewedAt: now, moderationReviewedBy: actorId,
          publishedAt: null, updatedAt: now });
        for (const item of ratings) tx.update(item.ref, item.data);
      } else {
        if (owner !== checkedOwner || owner === actorId) throw new ModerationConsoleError("Жалоба изменилась. Обновите список.", 409);
        tx.update(db.doc("users/" + owner), { moderationStatus: "blocked", moderationBlockedAt: now,
          moderationBlockedBy: actorId, updatedAt: now });
      }
    }
    const status = action === "report-status" ? input.status! : "resolved";
    tx.update(reference, { status, reviewedBy: actorId, reviewedAt: now, updatedAt: now });
    tx.set(db.collection("moderationLogs").doc(), {
      action, reportId: input.reportId, targetOwnerId: owner, status, reviewedBy: actorId, createdAt: now,
    });
  });
  return { ok: true };
}
