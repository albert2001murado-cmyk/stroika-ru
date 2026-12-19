import { randomUUID, createHash } from "crypto";
import { DatabaseError } from "./database/mutations";
import { reviewFields, reviewTarget } from "./feedback-server";
import { planRatingChanges } from "./review-ratings";
import { reviewDecision, visibleReview, REVIEW_POLICY_VERSION } from "./review-content-policy";
import { FieldValue, Timestamp } from "@/lib/database/admin-values";
import { getAdminDb } from "@/lib/firebase-admin";
import { deliverServerNotification } from "@/lib/server-notifications";

export function reviewInputFingerprint(data: Record<string, unknown>) {
  const fields = ["text", "rating", "authorId", "listingId", "requestId", "targetUserId", "listingAuthorId", "publicationId", "publicationKind"];
  return createHash("sha256").update(JSON.stringify(fields.map(key => data[key] ?? null))).digest("hex");
}

// Keep a single private, replaceable explanation for older mobile builds.
// No submitted text, public review, or push job is created on a refusal.
export async function saveReviewNotice(uid: string, url: string, reason: string) {
  const db = getAdminDb();
  const ref = db.doc(`users/${uid}/notifications/review-submission-notice`);
  await db.runTransaction(async tx => {
    const profile = await tx.get(db.doc("users/" + uid));
    if (!profile.exists || profile.get("moderationStatus") === "blocked" ||
        (await tx.get(db.doc("accountDeletionJobs/" + uid))).exists) return;
    const previous = await tx.get(ref);
    if (previous.get("url") === url && previous.get("body") === reason &&
        previous.get("createdAt")?.toMillis?.() > Date.now() - 60000) return;
    const now = FieldValue.serverTimestamp();
    tx.set(ref, {
      userId: uid, actorId: "system", actorName: "Строва", type: "moderation",
      title: "Отзыв не отправлен", body: reason, url, read: false,
      createdAt: now, updatedAt: now,
    });
  });
}

// Classification is local. The decision, author, publication, rating and audit
// entry commit atomically. Only the successful transaction sends a notification.
export async function processReview(reviewId: string) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(reviewId)) throw new Error("Некорректный отзыв.");
  const db = getAdminDb();
  const reference = db.collection("reviews").doc(reviewId);
  const runId = randomUUID();
  const saved = await db.runTransaction(async tx => {
    const snapshot = await tx.get(reference);
    const data = snapshot.data();
    if (!data || data.moderationStatus !== "pending") return null;
    const authorId = typeof data.authorId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(data.authorId) ? data.authorId : "";
    const read = async (path: string) => (await tx.get(db.doc(path))).data();
    const profile = authorId ? await read("users/" + authorId) : undefined;
    let verdict = reviewDecision(data);
    let canonical: Record<string, unknown> | null = null;
    let url = "/notifications";
    if (!profile || profile.moderationStatus === "blocked" || await read("accountDeletionJobs/" + authorId)) {
      verdict = { decision: "rejected", code: "review-author-unavailable", reason: "Аккаунт недоступен для публикации отзывов." };
    } else if (verdict.decision === "approved") {
      try {
        const target = reviewTarget(data);
        const fields = await reviewFields(data, authorId, profile, read);
        url = (target.kind === "listing" ? "/listing/" : "/requests/") + target.id;
        const previous = await tx.get(db.collection("reviews").where(target.field, "==", target.id));
        if (previous.docs.some(doc => doc.id !== reviewId && doc.get("authorId") === authorId && visibleReview(doc.data()))) {
          verdict = { decision: "rejected", code: "duplicate-review", reason: "Вы уже оставили отзыв об этой публикации." };
        } else {
          canonical = { ...fields, createdAt: data.createdAt instanceof Timestamp ? data.createdAt : Timestamp.now() };
        }
      } catch (error) {
        // Do not turn a database outage into a rejection.
        if (!(error instanceof DatabaseError) || !["invalid-argument", "permission-denied", "failed-precondition"].includes(String(error.code))) throw error;
        verdict = { decision: "rejected", code: "review-target-unavailable", reason: "Проверьте автора и доступность публикации." };
      }
    }
    const now = FieldValue.serverTimestamp();
    const decisionFields = {
      moderationInputFingerprint: reviewInputFingerprint(canonical || data),
      moderationStatus: verdict.decision, moderationRunId: runId, moderationStage: "complete",
      moderationReason: verdict.reason, moderationReasonCode: verdict.code,
      moderationPolicyVersion: REVIEW_POLICY_VERSION, moderationProvider: "automatic",
      moderationReviewedBy: "system", moderationReviewedAt: now, updatedAt: now,
      publishedAt: canonical ? now : null,
    };
    if (canonical) {
      const approved = { ...canonical, ...decisionFields };
      const ratings = await planRatingChanges(db, tx, reviewId, approved, approved);
      tx.set(reference, approved);
      for (const item of ratings) tx.update(item.ref, item.data);
    } else {
      tx.update(reference, { ...decisionFields, moderationLeaseUntil: FieldValue.delete() });
    }
    tx.set(db.collection("moderationLogs").doc("review_" + reviewId + "_" + runId), {
      kind: "review", publicationId: reviewId, ownerId: authorId, decision: verdict.decision,
      reason: verdict.reason, flagCodes: verdict.code ? [verdict.code] : [],
      policyVersion: REVIEW_POLICY_VERSION, provider: "automatic", createdAt: now,
    });
    return { ...verdict, authorId, url };
  });

  if (!saved) return { state: "skipped" as const, id: reviewId };
  if (saved.authorId && saved.code !== "review-author-unavailable") {
    const approved = saved.decision === "approved";
    await deliverServerNotification({
      recipientId: saved.authorId, actorId: "system", actorName: "Строва",
      title: approved ? "Отзыв опубликован" : "Отзыв отклонён",
      body: approved ? "Отзыв прошёл проверку и теперь виден другим пользователям." : saved.reason,
      url: saved.url, type: "moderation", entityId: reviewId,
      dedupeKey: "review-moderation:" + reviewId + ":" + runId + ":" + saved.decision,
    }).catch(() => console.error("review moderation notification failed"));
  }
  return { state: "processed" as const, id: reviewId, decision: saved.decision, reason: saved.reason };
}

export async function runReviewModerationBatch(maximum = 30) {
  const snapshot = await getAdminDb()
    .collection("reviews")
    .where("moderationStatus", "==", "pending")
    .limit(Math.max(1, Math.min(100, Math.floor(maximum))))
    .get();
  const results = [];
  for (const document of snapshot.docs) {
    try {
      results.push(await processReview(document.id));
    } catch (error) {
      console.error("review moderation failed", document.id, error);
      results.push({ state: "failed" as const, id: document.id });
    }
  }
  return {
    found: snapshot.size,
    processed: results.filter((item) => item.state === "processed").length,
    failed: results.filter((item) => item.state === "failed").length,
    results,
  };
}
