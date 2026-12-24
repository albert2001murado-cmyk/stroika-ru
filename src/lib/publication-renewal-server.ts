import { individualProfileError } from "./individual-name";
import { removeExpiryAlerts } from "./listing-expiry-server";
import { FieldValue, Timestamp } from "@/lib/database/admin-values";
import { FREE_LIMIT, canRenewFree } from "./free-placement";
import { freePlacementRef, recordFreePlacement } from "./free-placement-server";
import { publicationHash, publicationCatalogPath, ownPublications, assertPublicationSlot } from "./publication-slot-server";
import { AccountApiError } from "./account-api-server";
import { getAdminDb } from "./firebase-admin";
import { canAccountPublish } from "./accountVerification";
import { listingReminderDay, isPublicationExpired, oneCalendarMonthAfter, publicationDateMillis, publicationExpiryMillis } from "./publication-lifetime";

export type PublicationKind = "listing" | "request";
export class PublicationRenewalError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function renewOwnedPublication(input: {
  uid: string; authTime: number; kind: PublicationKind; publicationId: string; expectedExpiresAt: number;
}) {
  const db = getAdminDb();
  const ref = db.collection(input.kind === "listing" ? "listings" : "customerRequests").doc(input.publicationId);
  return db.runTransaction(async transaction => {
    const [profile, revocation, snapshot] = await Promise.all([
      transaction.get(db.collection("users").doc(input.uid)),
      transaction.get(db.collection("authRevocations").doc(input.uid)),
      transaction.get(ref),
      input.kind === "listing" ? transaction.get(freePlacementRef(input.uid)) : Promise.resolve(null),
    ]);
    if (revocation.exists && !(input.authTime > revocation.data()?.validAfter)) {
      throw new PublicationRenewalError("Сессия недействительна. Войдите снова.", 401);
    }
    const user = profile.data() || {};
    if (!profile.exists || user.moderationStatus === "blocked") throw new PublicationRenewalError("Аккаунту недоступна публикация.", 403);
    if (!canAccountPublish(user)) {
      throw new PublicationRenewalError("Аккаунту недоступна повторная публикация. Обратитесь в поддержку.", 403);
    }
    if (!snapshot.exists) throw new PublicationRenewalError("Объявление не найдено.", 404);
    const source = snapshot.data() || {};
    const owner = input.kind === "listing" ? source.authorId : source.customerId;
    if (owner !== input.uid) throw new PublicationRenewalError("Повторно разместить объявление может только его владелец.", 403);
    if (!["", "approved", "pending", "manual_review", "rejected", "payment_required"].includes(String(source.moderationStatus || "")) || source.deleted === true || source.isDeleted === true || source.hidden === true || source.isHidden === true) {
      throw new PublicationRenewalError("Повторная публикация этого объявления недоступна. Обратитесь в поддержку.", 403);
    }
    const now = Timestamp.now();
    const deadline = publicationExpiryMillis(source);
    if (!deadline) throw new PublicationRenewalError("Не удалось определить срок объявления. Обратитесь в поддержку.", 409);
    if (deadline !== input.expectedExpiresAt) {
      // A retry, or the same button pressed on another device, must not add another month.
      if (Number(source.renewalCount) > 0 && deadline > input.expectedExpiresAt && !isPublicationExpired(source, now.toMillis())) {
        return { kind: input.kind, publicationId: input.publicationId, alreadyRenewed: true,
          extendedFrom: publicationDateMillis(source.extendedFrom) || null, renewedAt: publicationDateMillis(source.renewedAt),
          createdAt: publicationDateMillis(source.createdAt), expiresAt: deadline, publicationTermDays: source.publicationTermDays === 30 ? 30 : null,
          renewalCount: Number(source.renewalCount) || 0, moderationStatus: String(source.moderationStatus || "approved") };
      }
      throw new PublicationRenewalError("Срок объявления изменился. Обновите профиль и повторите попытку.", 409);
    }
    const early = now.toMillis() < deadline;
    if (early && (input.kind !== "listing" || !listingReminderDay(source, now.toMillis()))) {
      throw new PublicationRenewalError(input.kind === "listing" ? "Продлить активную анкету можно в последние три дня размещения." : "Повторная публикация появится после окончания срока.", 409);
    }
    const nameError = individualProfileError(user);
    if (nameError) throw new PublicationRenewalError(nameError, 400);
    const publicName = String(user.displayName || user.name || user.companyName || "").trim();
    const author = publicName ? (input.kind === "listing" ? { authorName: publicName } : { customerName: publicName }) : {};
    const catalog = publicationCatalogPath(source);
    if (input.kind === "listing") {
      if (!canRenewFree(source)) throw new AccountApiError("Бесплатное продление уже использовано", 409, "renewal-used");
    }
    const owned = await ownPublications(transaction, input.uid);
    assertPublicationSlot(owned, { ...source, ...catalog }, input.kind, input.kind === "listing" ? FREE_LIMIT : Number.MAX_SAFE_INTEGER, input.publicationId, now.toMillis());
    const expiresAt = oneCalendarMonthAfter(early ? deadline : now.toMillis());
    const renewalCount = Math.max(0, Math.floor(Number(source.renewalCount) || 0)) + 1;
    const firstCreatedAt = publicationDateMillis(source.firstCreatedAt) || publicationDateMillis(source.createdAt) || publicationDateMillis(source.publishedAt);
    if (input.kind === "listing") await removeExpiryAlerts(transaction, input.uid, input.publicationId, deadline);
    // Extending an already visible, unchanged listing is not a new submission.
    // In particular, never approve a pending/hidden listing or bump it in search.
    if (early) {
      transaction.update(ref, {
        ...author, extendedFrom: Timestamp.fromMillis(deadline), renewedAt: now, updatedAt: now,
        firstCreatedAt: firstCreatedAt ? Timestamp.fromMillis(firstCreatedAt) : null,
        expiresAt: Timestamp.fromMillis(expiresAt), renewalCount,
      });
      recordFreePlacement(transaction, input.uid, catalog.catalogSection, false);
      return { kind: input.kind, publicationId: input.publicationId, alreadyRenewed: false,
        createdAt: publicationDateMillis(source.createdAt), renewedAt: now.toMillis(), extendedFrom: deadline,
        expiresAt, publicationTermDays: source.publicationTermDays === 30 ? 30 : null, renewalCount, moderationStatus: String(source.moderationStatus || "approved") };
    }
    transaction.update(ref, {
      ...author, extendedFrom: FieldValue.delete(),
      // createdAt is the current placement date, so existing feeds also surface a renewed ad.
      ...catalog, publicationTermDays: FieldValue.delete(),
      engagementTopicKey: publicationHash(`${catalog.catalogSection}:${catalog.catalogCategoryId}:${catalog.subcategory}`),
      firstCreatedAt: firstCreatedAt ? Timestamp.fromMillis(firstCreatedAt) : null,
      createdAt: now, renewedAt: now, expiresAt: Timestamp.fromMillis(expiresAt), renewalCount,
      publishedAt: null, updatedAt: now,
      status: "active",
      moderationStatus: "pending", moderationStage: "queued", moderationSubmittedAt: now,
      moderationReason: "", moderationReasonCode: "", moderationFlags: [],
      moderationRunId: FieldValue.delete(), moderationLeaseUntil: FieldValue.delete(),
      moderationNextRetryAt: FieldValue.delete(), moderationRetryFingerprint: FieldValue.delete(),
      moderationRetryCount: 0,
    });
    if (input.kind === "listing") recordFreePlacement(transaction, input.uid, catalog.catalogSection, false);
    return { kind: input.kind, publicationId: input.publicationId, alreadyRenewed: false,
      createdAt: now.toMillis(), renewedAt: now.toMillis(), extendedFrom: null, expiresAt, publicationTermDays: null, renewalCount, moderationStatus: "pending" };
  });
}
