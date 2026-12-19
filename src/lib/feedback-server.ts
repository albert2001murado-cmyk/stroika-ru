import { Timestamp } from "firebase-admin/firestore";
import { DatabaseError } from "./database/mutations";
import type { PostgresFirestore } from "./database/postgres";
import { reviewDecision, visibleReview } from "./review-content-policy";
import { codeLike, reviewProbe } from "./review-text";

type Data = Record<string, unknown>;
type Read = (path: string) => Promise<Data | undefined>;

// The original mobile form ignores server error messages. Only attach a
// private explanation to a verified author's own, well-formed submission.
export class ReviewSubmissionError extends DatabaseError {
  constructor(code: string, reason: string, status: number, readonly noticeUrl: string) {
    super(code, reason, status);
  }
}
const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(id);
function invalid(message = "Проверьте данные публикации."): never {
  throw new DatabaseError("invalid-argument", message);
}
function denied(): never {
  throw new DatabaseError("permission-denied", "Действие недоступно для этого аккаунта.", 403);
}
function label(value: unknown, fallback: string, max = 160) {
  const clean = typeof value === "string" ? value.replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, max) : "";
  return !clean || codeLike(reviewProbe(clean)) || clean.includes("@") ? fallback : clean;
}
function avatar(value: unknown) {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export function reviewTarget(input: Data) {
  const listing = validId(input.listingId);
  const id = listing ? input.listingId : input.requestId;
  const kind = listing ? "listing" : "request";
  const field = listing ? "listingId" : "requestId";
  if (!validId(id) || (listing ? input.requestId != null : input.listingId != null) ||
      (input.publicationId != null && input.publicationId !== id) ||
      (input.publicationKind != null && input.publicationKind !== kind)) invalid();
  return { field, kind, id, path: (listing ? "listings/" : "customerRequests/") + id };
}

// Used at intake and again inside the final moderation transaction.
// Reviews are open to signed-in users. No prior offer or contract is required.
export async function reviewFields(input: Data, uid: string, profile: Data, read: Read) {
  if (!validId(uid) || input.authorId !== uid || (input.userId != null && input.userId !== uid) ||
      profile.moderationStatus === "blocked") denied();
  const target = reviewTarget(input);
  const publication = await read(target.path);
  if (!publication || publication.hidden || publication.isHidden || publication.deleted || publication.isDeleted ||
      (publication.moderationStatus && publication.moderationStatus !== "approved") ||
      ["deleted", "rejected", "pending", "draft"].includes(String(publication.status))) {
    throw new DatabaseError("failed-precondition", "Эта публикация недоступна для отзывов.", 409);
  }
  const listing = target.kind === "listing";
  const ownerId = (listing ? publication.authorId : publication.customerId) || publication.userId;
  if (!validId(ownerId) || (input.targetUserId && input.targetUserId !== ownerId) ||
      (input.listingAuthorId && (!listing || input.listingAuthorId !== ownerId))) invalid();
  if (uid === ownerId) invalid("Нельзя оставить отзыв о себе.");
  const owner = await read("users/" + ownerId);
  if (!owner || owner.moderationStatus === "blocked") denied();
  const title = label(publication.title, listing ? "Объявление" : "Заявка", 250);
  return {
    ...(listing ? { listingId: target.id, listingTitle: title, listingAuthorId: ownerId }
                : { requestId: target.id, requestTitle: title }),
    targetUserId: ownerId, targetUserName: label(owner.displayName || owner.name, "Пользователь"),
    publicationId: target.id, publicationKind: target.kind, publicationTitle: title,
    authorId: uid, authorName: label(profile.displayName || profile.name, "Пользователь"),
    authorAvatarUrl: avatar(profile.avatarUrl ?? profile.photoURL),
    text: typeof input.text === "string" ? input.text.trim() : "", rating: input.rating,
  };
}

// A public response is built from an allowlist, including for historical records.
export function publicReview(data: Data) {
  if (!visibleReview(data)) return null;
  const item: Data = {
    text: data.text, rating: data.rating, moderationStatus: "approved",
    authorName: label(data.authorName, "Пользователь"), authorAvatarUrl: avatar(data.authorAvatarUrl),
  };
  if (data.createdAt instanceof Timestamp || typeof data.createdAt === "number") item.createdAt = data.createdAt;
  for (const key of ["authorId", "listingId", "requestId", "publicationId", "listingAuthorId", "targetUserId"]) {
    if (validId(data[key])) item[key] = data[key];
  }
  if (data.publicationKind === "listing" || data.publicationKind === "request") item.publicationKind = data.publicationKind;
  for (const key of ["listingTitle", "requestTitle", "publicationTitle", "targetUserName"]) {
    if (typeof data[key] === "string") item[key] = label(data[key], "", 250);
  }
  return item;
}

const reasons = new Set(["Мошенничество", "Спам или реклама", "Оскорбления", "Запрещённые услуги",
  "Недостоверная информация", "Чужие фотографии", "Другое"]);

// Never use a reporter's copy of the message, title or owner as evidence.
export async function resolveReport(input: Data, read: Read) {
  const { targetId: id, reporterId: uid, targetType: kind } = input;
  if (!validId(id) || !validId(uid)) invalid();
  let owner: unknown;
  let title = "";
  let snapshot: { chatId?: string; text: string } | null = null;
  switch (kind) {
    case "profile": case "user":
      owner = id;
      break;
    case "listing": case "request": {
      const pub = await read((kind === "listing" ? "listings/" : "customerRequests/") + id);
      owner = (kind === "listing" ? pub?.authorId : pub?.customerId) || pub?.userId;
      title = label(pub?.title, "Публикация", 250);
      break;
    }
    case "review": {
      const review = await read("reviews/" + id);
      if (!review || !visibleReview(review)) invalid();
      owner = review.authorId;
      title = "Отзыв";
      snapshot = { text: String(review.text).slice(0, 1000) };
      break;
    }
    case "message": case "chat": {
      const chatId = kind === "chat" ? id : (input.targetSnapshot as Data | null)?.chatId;
      if (!validId(chatId)) invalid();
      const chat = await read("chats/" + chatId);
      const members = chat?.participantIds ?? chat?.participants;
      if (!Array.isArray(members) || !members.includes(uid)) denied();
      if (kind === "chat") {
        if (members.length !== 2 || chat?.isGroup || chat?.chatType === "group") {
          invalid("В группе пожалуйтесь на конкретное сообщение.");
        }
        owner = members.find(member => member !== uid);
      } else {
        const msg = await read("chats/" + chatId + "/messages/" + id);
        if (!msg || !members.includes(msg.senderId)) denied();
        owner = msg.senderId;
        title = "Сообщение в чате";
        snapshot = { chatId, text: typeof msg.text === "string" ? msg.text.slice(0, 3000) : "" };
      }
      break;
    }
    default: invalid();
  }
  if (!validId(owner) || owner === uid || (input.targetOwnerId && input.targetOwnerId !== owner)) denied();
  const profile = await read("users/" + owner);
  if (!profile) denied();
  const name = label(profile.displayName || profile.name, "Пользователь");
  return { targetOwnerId: owner, targetId: id, targetType: kind, targetTitle: title || (kind === "chat" ? "Чат с " + name : name), targetSnapshot: snapshot };
}

// Executed on the same SERIALIZABLE connection as the insert. Only a fresh
// pending review or a fresh open report can be created through the public API.
export async function newFeedback(db: PostgresFirestore, root: "reviews" | "reports",
  id: string, input: Data, uid: string, profile: Data, now: Timestamp) {
  if (!validId(id) || !validId(uid) || !profile || profile.moderationStatus === "blocked") denied();
  const read: Read = async path => (await db.doc(path).get()).data();
  const reviews = root === "reviews";
  const byUser = db.collection(root).where(reviews ? "authorId" : "reporterId", "==", uid);
  const maximum = reviews ? 5 : 10;
  const recent = await byUser.where("createdAt", ">=", Timestamp.fromMillis(now.toMillis() - 600000)).limit(maximum).get();
  if (recent.size >= maximum) throw new DatabaseError("resource-exhausted", "Слишком много отправок. Подождите 10 минут.", 429);
  const dates = { createdAt: now, updatedAt: now };
  if (reviews) {
    if (input.moderationStatus !== "pending" || (input.moderationStage ?? "queued") !== "queued") denied();
    const target = reviewTarget(input);
    const fields = await reviewFields(input, uid, profile, read);
    // Older builds include display fields. This is a UI hint only. The
    // recipient, URL and explanation never come from these display fields.
    const noticeUrl = typeof input.authorName === "string" && typeof input.publicationTitle === "string"
      ? (target.kind === "listing" ? "/listing/" : "/requests/") + target.id : "";
    const verdict = reviewDecision(input);
    if (verdict.decision !== "approved") {
      throw new ReviewSubmissionError("invalid-argument", verdict.reason, 400, noticeUrl);
    }
    const duplicates = await byUser.where(target.field, "==", target.id).get();
    if (duplicates.docs.some(doc => doc.get("moderationStatus") === "pending" || visibleReview(doc.data()))) {
      throw new ReviewSubmissionError("already-exists", "Вы уже отправили отзыв об этой публикации.", 409, noticeUrl);
    }
    return { ...fields, ...dates, moderationStatus: "pending", moderationStage: "queued", moderationReason: "" };
  }
  if (input.reporterId !== uid || input.status !== "open") denied();
  if (typeof input.reason !== "string" || !reasons.has(input.reason) ||
      typeof input.comment !== "string" || input.comment.length > 3000) invalid("Проверьте причину и текст жалобы.");
  const target = await resolveReport(input, read);
  if (recent.docs.some(doc => doc.get("targetType") === target.targetType && doc.get("targetId") === target.targetId &&
      doc.get("targetSnapshot")?.chatId === target.targetSnapshot?.chatId)) {
    throw new DatabaseError("already-exists", "Жалоба уже отправлена.", 409);
  }
  return { ...target, ...dates, reporterId: uid, reporterName: label(profile.displayName || profile.name, "Пользователь"),
    reason: input.reason, comment: input.comment.trim(), status: "open", source: input.source === "mobile" ? "mobile" : "web" };
}
