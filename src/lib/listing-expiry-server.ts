import { FieldValue, Timestamp, type DocumentData, type Transaction, type QueryDocumentSnapshot } from "@/lib/database/admin-values";
import { getAdminDb } from "./firebase-admin";
import { isFirestoreQuotaError } from "./background-worker-runtime";
import { canRenewFree } from "./free-placement";
import { listingReminderDay, oneCalendarMonthAfter, publicationDateMillis, publicationExpiryMillis, publicationTermDisplay, REMINDER_DAY_MS as DAY } from "./publication-lifetime";
import { deliverServerNotification, notificationDocumentId } from "./server-notifications";

export type ExpiryReminder = { deadline: number; day: 1 | 2 | 3 };
const key = (id: string, deadline: number, day: number) => `listing-expiry:v1:${id}:${deadline}:${day}`;

export function currentReminder(data: DocumentData | undefined, uid: string, expected: ExpiryReminder, now = Date.now()) {
  return Boolean(data && data.authorId === uid && expected?.day && listingReminderDay(data, now) === expected.day &&
    publicationExpiryMillis(data) === expected.deadline);
}

// Once a listing has been renewed, its old alerts are no longer actionable.
// Keep delivery receipts separate from the user's deletable inbox.
export async function removeExpiryAlerts(tx: Transaction, uid: string, id: string, deadline: number) {
  const db = getAdminDb();
  const saved = await Promise.all([1, 2, 3].map(day => {
    const n = notificationDocumentId(uid, key(id, deadline, day));
    return tx.get(db.doc(`users/${uid}/notifications/${n}`));
  }));
  for (const doc of saved) if (doc.exists && doc.get("type") === "listing_expiry") tx.delete(doc.ref);
}

async function notify(id: string, data: DocumentData, now: number) {
  const day = listingReminderDay(data, now), uid = data.authorId;
  if (!day || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || typeof uid !== "string" || !uid || uid.includes("/")) return false;
  const term = publicationTermDisplay(data, now);
  const target = { deadline: term.deadline, day };
  const dedupeKey = key(id, target.deadline, day);
  const db = getAdminDb();
  // Fast path. The transactional receipt is authoritative even across two processes.
  if ((await db.doc("engagementDeliveries/" + notificationDocumentId(uid, dedupeKey)).get()).exists) return false;
  const title = String(data.title || "").replace(/\s+/g, " ").trim();
  const subject = title ? "«" + (title.length > 62 ? title.slice(0, 61) + "…" : title) + "»" : "Анкета";
  const canExtend = canRenewFree(data);
  const result = await deliverServerNotification({
    type: "listing_expiry", recipientId: uid, entityId: id, actorId: "system",
    url: "/profile?renew=" + encodeURIComponent(id),
    title: day === 1 ? "Последний день размещения анкеты" : `До конца размещения — ${day} дня`,
    body: `${subject} исчезнет из поиска ${term.date} ${term.time}. ` +
      (canExtend ? "Продлите размещение бесплатно на месяц." : "Бесплатное продление уже использовано. Анкета останется в профиле."),
    durableDedupe: true, dedupeKey, expiryReminder: target,
  }, async tx => {
    const fresh = (await tx.get(db.doc("listings/" + id))).data();
    return currentReminder(fresh, uid, target) && fresh?.title === data.title && canRenewFree(fresh) === canExtend;
  });
  return result.ok && !("duplicate" in result) && !("blocked" in result);
}

// Older releases cap visibility at createdAt + one month. At the start of
// the next term, expose its actual start to those releases as well.
// Never write a future creation date, re-open a listing, or grant another renewal.
async function startExtendedTerms(now: number) {
  const db = getAdminDb();
  const due = await db.collection("listings").where("extendedFrom", ">", Timestamp.fromMillis(0))
    .where("extendedFrom", "<=", Timestamp.fromMillis(now)).orderBy("extendedFrom").select("extendedFrom").limit(500).get();
  for (const item of due.docs) {
    await db.runTransaction(async tx => {
      const current = (await tx.get(item.ref)).data();
      const start = publicationDateMillis(current?.extendedFrom);
      if (!current || !start || start > now || current.renewalCount !== 1 ||
          publicationDateMillis(current.expiresAt) !== oneCalendarMonthAfter(start)) return;
      tx.update(item.ref, { createdAt: Timestamp.fromMillis(start), extendedFrom: FieldValue.delete(), publicationTermDays: FieldValue.delete() });
    });
  }
}

// Server-side only. Load the next 72 hours in pages, including older placements
// with no saved deadline. A calendar month is 28–31 days in Moscow.
export async function runListingExpiryBatch(pageSize = 200) {
  const db = getAdminDb(), now = Date.now();
  await startExtendedTerms(now);
  const limit = Math.min(500, Math.max(1, Math.floor(pageSize)));
  const fields = ["authorId", "title", "createdAt", "publishedAt", "expiresAt", "renewalCount", "extendedFrom",
    "publicationTermDays", "status", "moderationStatus", "archived", "deleted", "isDeleted", "hidden", "isHidden", "isActive"];
  const seen = new Set<string>();
  let notified = 0, failures = 0;
  for (const field of ["expiresAt", "createdAt", "publishedAt"]) {
    const direct = field === "expiresAt";
    const query = db.collection("listings")
      .where(field, ">", Timestamp.fromMillis(direct ? now : now - 32 * DAY))
      .where(field, "<=", Timestamp.fromMillis(direct ? now + 3 * DAY : now - 24 * DAY))
      .orderBy(field).select(...fields).limit(limit);
    let cursor: QueryDocumentSnapshot | undefined;
    while (true) {
      const page = await (cursor ? query.startAfter(cursor) : query).get();
      for (let i = 0; i < page.docs.length; i += 4) {
        await Promise.all(page.docs.slice(i, i + 4).map(async doc => {
          const value = doc.data();
          if (seen.has(doc.id) || !listingReminderDay(value, now)) return;
          seen.add(doc.id);
          try { if (await notify(doc.id, value, now)) notified++; }
          catch (error) {
            if (isFirestoreQuotaError(error)) throw error;
            failures++;
          }
        }));
      }
      if (page.size < limit) break;
      cursor = page.docs[page.docs.length - 1];
    }
  }
  if (failures) console.warn("Listing expiry reminders will retry", { failures });
  return { candidates: seen.size, notified, failures };
}
