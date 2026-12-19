import { auth, db } from "./firebase";
import { addDoc, collection, serverTimestamp } from "./database/client";
import { reviewTextError } from "./review-text";

export async function submitPublicationReview(kind: "listing" | "request", id: string, authorId: string, rating: number, raw: string) {
  const user = auth.currentUser;
  const text = raw.trim();
  const error = reviewTextError(text);
  if (!user || user.uid !== authorId) throw Object.assign(new Error(), { code: "unauthenticated" });
  if (error) throw Object.assign(new Error(error), { code: "invalid-argument" });
  const review = await addDoc(collection(db, "reviews"), {
    ...(kind === "listing" ? { listingId: id } : { requestId: id }),
    publicationId: id, publicationKind: kind, authorId, rating, text,
    moderationStatus: "pending", moderationStage: "queued",
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  // Once committed, a lost notification must not prompt a duplicate submission.
  const queued = { published: false, message: "Отзыв сохранён и ждёт проверки." };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const token = await user.getIdToken();
    if (auth.currentUser?.uid !== user.uid) return queued;
    const response = await fetch("/api/moderation/review/submit", {
      method: "POST", signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ reviewId: review.id }),
    });
    if (!response.ok) return queued;
    const result = await response.json();
    if (result?.decision === "approved") return { published: true, message: "Отзыв опубликован." };
    if (result?.decision === "rejected") return { published: false, message: result.reason || "Отзыв отклонён." };
    return queued;
  } catch {
    return queued;
  } finally { clearTimeout(timeout); }
}
