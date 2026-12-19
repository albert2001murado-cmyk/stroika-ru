import { NextRequest } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { accountActor, accountBody, accountFailure, accountJson, AccountApiError } from "@/lib/account-api-server";
import { processReview } from "@/lib/review-moderation-server";
import { visibleReview } from "@/lib/review-content-policy";
import { hasModeratorClaim } from "@/lib/security-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const actor = await accountActor(request, "review-moderation");
    const body = await accountBody(request);
    const id = body.reviewId;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) {
      throw new AccountApiError("Некорректный отзыв");
    }
    const review = await getAdminDb().collection("reviews").doc(id).get();
    if (!review.exists) throw new AccountApiError("Отзыв не найден", 404);
    if (review.get("authorId") !== actor.uid && !hasModeratorClaim(actor)) {
      throw new AccountApiError("Нет доступа к отзыву", 403);
    }
    const result = await processReview(id);
    // The automatic check can finish before the client asks for its result.
    // Report the committed decision without publishing or notifying twice.
    if (result.state === "skipped") {
      const current = (await review.ref.get()).data();
      if (current && current.authorId === actor.uid && current.moderationStage === "complete") {
        if (current.moderationStatus === "approved" && visibleReview(current)) {
          return accountJson({ ok: true, ...result, decision: "approved" });
        }
        if (current.moderationStatus === "rejected") {
          return accountJson({ ok: true, ...result, decision: "rejected", reason: "Отзыв не прошёл проверку." });
        }
      }
    }
    return accountJson({ ok: true, ...result });
  } catch (error) {
    return accountFailure(error);
  }
}
