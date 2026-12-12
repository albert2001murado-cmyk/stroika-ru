import { after, NextRequest, NextResponse } from "next/server";
import { confirmReset, prepareReset } from "@/lib/password-reset-server";
import { readVerificationBody } from "@/lib/verification-api-server";
import { SecurityError } from "@/lib/account-security-session";
import { AUTH_PROTOCOL, AUTH_RELEASE } from "@/lib/account-security-protocol";
import { assertAuthDeployment, authDeploymentHealth } from "@/lib/account-security-deployment";
import { noteFirestoreQuota } from "@/lib/background-worker-runtime";
import {
  beginSecurityEnrollment, completeSecurityLogin, finishSecurityEnrollment, manageSecurity,
  endSecuritySession, securityActor, securityRate, securityStatus, startSecurityLogin,
} from "@/lib/account-security-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization, Origin", "X-Content-Type-Options": "nosniff", "X-Strova-Auth-Protocol": AUTH_PROTOCOL, "X-Strova-Auth-Release": AUTH_RELEASE, ...(status === 429 ? { "Retry-After": "600" } : status === 503 ? { "Retry-After": "900" } : {}) },
});
function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  // Native clients do not send Origin. No cookies authenticate these APIs.
  if (!origin) return;
  const allowed = new Set([new URL(request.url).origin, process.env.STROVA_PUBLIC_ORIGIN, "https://strovaru.ru", "https://www.strovaru.ru"].filter(Boolean));
  if (!allowed.has(origin)) throw new SecurityError("Недопустимый источник запроса", "security/origin", 403);
}
function failure(error: unknown) {
  if (noteFirestoreQuota(error)) return json({ error: "Сервис временно недоступен. Повторите попытку позже", code: "security/database-unavailable" }, 503);
  if (error instanceof SecurityError) return json({ error: error.message, code: error.code }, error.status);
  const status = Number((error as { status?: number })?.status);
  if ([400, 408, 413, 415].includes(status))
    return json({ error: "Не удалось прочитать запрос. Повторите действие", code: "security/request" }, status);
  console.error("Account security failed", { code: String((error as { code?: string })?.code || "internal").slice(0, 80) });
  return json({ error: "Не удалось подтвердить действие. Повторите попытку", code: "security/unavailable" }, 503);
}
type Context = { params: Promise<{ action: string }> };
export async function GET(request: NextRequest, context: Context) {
  try {
    const action = (await context.params).action;
    if (action === "health") return json(authDeploymentHealth());
    if (action !== "status") return json({ error: "Не найдено" }, 404);
    assertAuthDeployment(request.headers.get("x-strova-firebase-project"));
    return json(await securityStatus(await securityActor(request)));
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest, context: Context) {
  try {
    sameOrigin(request);
    const action = (await context.params).action;
    if (!["login", "challenge", "begin", "finish", "manage", "logout", "password-reset", "password-reset-confirm"].includes(action)) return json({ error: "Не найдено" }, 404);
    assertAuthDeployment(request.headers.get("x-strova-firebase-project"));
    // Trust forwarding headers ONLY after the reverse proxy is configured to replace them.
    const ip = process.env.STROVA_TRUST_PROXY_HEADERS === "true"
      ? (request.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 80) : "shared";
    await securityRate("entry:" + ip, 100, 60_000);
    const body = await readVerificationBody(request, 4096);
    if (action === "password-reset") {
      after(await prepareReset(body, ip));
      return json({ accepted: true }, 202);
    }
    if (action === "password-reset-confirm") return json(await confirmReset(body));
    if (action === "login") return json(await startSecurityLogin(body));
    if (action === "challenge") return json(await completeSecurityLogin(body));
    const actor = await securityActor(request);
    if (action === "logout") return json(await endSecuritySession(actor));
    if (action === "begin") return json(await beginSecurityEnrollment(actor, body));
    if (action === "finish") return json(await finishSecurityEnrollment(actor, body));
    return json(await manageSecurity(actor, body));
  } catch (error) { return failure(error); }
}
