import type { Firestore, Transaction, DocumentData, DocumentReference } from "firebase-admin/firestore";
import { visibleReview } from "./review-content-policy";

export function ratingFields(collection: string, values: DocumentData[]) {
  const valid = values.filter(visibleReview);
  const ratingAverage = valid.length
    ? Math.round(valid.reduce((sum, item) => sum + Number(item.rating), 0) * 10 / valid.length) / 10
    : 0;
  return { ratingAverage, ...(collection === "listings" ? { averageRating: ratingAverage } : {}), reviewsCount: valid.length };
}

// All reads precede all writes. Compute the post-decision rating in the same
// transaction, so the review and the counters become visible together.
export async function planRatingChanges(db: Firestore, tx: Transaction, reviewId: string,
  current: DocumentData, approved: DocumentData | null) {
  const updates: Array<{ ref: DocumentReference; data: DocumentData }> = [];
  const targets = [
    ["listings", "listingId", current.listingId],
    ["users", "targetUserId", current.targetUserId || current.listingAuthorId],
  ] as const;
  for (const [collection, field, id] of targets) {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) continue;
    const target = await tx.get(db.collection(collection).doc(id));
    if (!target.exists) continue;
    const reviews = await tx.get(db.collection("reviews").where(field, "==", id));
    const values = reviews.docs.filter(doc => doc.id !== reviewId).map(doc => doc.data());
    if (approved) values.push(approved);
    updates.push({ ref: target.ref, data: ratingFields(collection, values) });
  }
  return updates;
}
