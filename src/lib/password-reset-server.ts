import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { Timestamp } from "@/lib/database/admin-values";
import { getAdminDb, getRawAdminAuth } from "./firebase-admin";
import { decryptSecret, digest, hashPassword, opaqueId, validPassword } from "./account-security-crypto";
import { SecurityError } from "./account-security-session";
import { lockFirebaseCredential, securityRate } from "./account-security-server";
import { resetMailPassword, resetMinutes, sendResetMail } from "./password-reset-mail";

const invalid = () => new SecurityError("Ссылка недействительна или устарела. Запросите новое письмо.", "security/reset-invalid", 400);
const ticketRef = (token: string) => getAdminDb().doc("accountSecurityChallenges/" + digest("password-reset:" + token));
const normalize = (email?: string) => (email || "").trim().toLowerCase();
const validEmail = (s: string) => s.length <= 254 && /^[^\s@\x00-\x1f\x7f<>,;:"\\]+@[^\s@\x00-\x1f\x7f<>,;:"\\]+\.[^\s@\x00-\x1f\x7f<>,;:"\\]+$/u.test(s);

export async function prepareReset(body: Record<string, unknown>, ip: string) {
  const email = normalize(typeof body.email === "string" ? body.email : "");
  if (!validEmail(email)) throw new SecurityError("Проверьте электронную почту.", "auth/invalid-email");
  resetMailPassword();
  if (ip && ip !== "shared") await securityRate("reset-ip:" + ip, 20);
  await securityRate("reset-address:" + email, 3);
  // No account lookup or SMTP round trip before the identical public response.
  return async () => {
    let stage = "lookup";
    try {
      const account = await getRawAdminAuth().getUserByEmail(email);
      const address = normalize(account.email);
      if (account.disabled || email !== address || !validEmail(address)) return;
      const uid = account.uid, db = getAdminDb();
      stage = "database";
      const token = randomBytes(32).toString("hex");
      const issued = await db.runTransaction(async tx => {
        const profile = await tx.get(db.doc("users/" + uid));
        const deletion = await tx.get(db.doc("accountDeletionJobs/" + uid));
        const state = (await tx.get(db.doc("accountSecurity/" + uid))).data();
        if (deletion.exists || profile.get("moderationStatus") === "blocked" ||
            state?.credentialOperationUntil?.toMillis() > Date.now()) return false;
        tx.set(ticketRef(token), {
          kind: "password-reset", uid, addressHash: digest(address), epoch: state?.epoch || "",
          mfa: state?.enabled === true, providerVersion: account.tokensValidAfterTime || "",
          expiresAt: Timestamp.fromMillis(Date.now() + resetMinutes * 60_000),
        });
        return true;
      });
      if (!issued) return;
      stage = "smtp";
      try {
        await sendResetMail(address, token, body.source === "app");
      } catch (error) {
        const smtp = error as { responseCode?: number; command?: string; code?: string };
        // Retry only on explicit temporary rejection or failed initial connection.
        // A timeout following DATA may mean the server already accepted the message.
        const temporary = (smtp.responseCode || 0) >= 400 && (smtp.responseCode || 0) < 500;
        if (!temporary && !(smtp.command === "CONN" && smtp.code !== "EAUTH")) throw error;
        await wait(1500);
        await sendResetMail(address, token, body.source === "app");
      }
      console.info("[reset-mail] accepted");
    } catch (error) {
      const code = String((error as { code?: string })?.code || "");
      if (stage === "lookup" && code === "auth/user-not-found") return;
      // SMTP errors can contain the message body or recipient. Log only allowlisted codes.
      const safe = /^(EAUTH|EENVELOPE|ENOTFOUND|ENOENT|ECONNECTION|ECONNREFUSED|ETIMEDOUT|ESOCKET|EMESSAGE|EDNS|ETLS|auth\/insufficient-permission)$/.test(code);
      console.error("[reset-mail] " + stage + " " + (safe ? code : "failed"));
    }
  };
}

export async function confirmReset(body: Record<string, unknown>) {
  const token = body.token, password = body.password;
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) throw invalid();
  if (!validPassword(password) || password.length < 8 || !password.trim())
    throw new SecurityError("Введите пароль от 8 символов длиной до 256 байт.", "security/reset-password");
  const db = getAdminDb(), ref = ticketRef(token);
  const ticket = (await ref.get()).data();
  if (ticket?.kind !== "password-reset" || ticket.expiresAt.toMillis() <= Date.now()) throw invalid();
  const uid: string = ticket.uid, auth = getRawAdminAuth();
  const user = await auth.getUser(uid).catch(error => {
    if (error?.code === "auth/user-not-found") throw invalid();
    throw error;
  });
  if (user.disabled || !user.email || digest(normalize(user.email)) !== ticket.addressHash ||
      (user.tokensValidAfterTime || "") !== ticket.providerVersion) throw invalid();

  const security = db.doc("accountSecurity/" + uid), epoch = opaqueId();
  const passwordHash = ticket.mfa ? await hashPassword(password) : null;
  // Consume once and invalidate sibling links, pending enrollment, sessions and old
  // challenges in a single transaction. Never call external services on a retry.
  await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data(), state = (await tx.get(security)).data();
    const profile = await tx.get(db.doc("users/" + uid));
    const deleting = await tx.get(db.doc("accountDeletionJobs/" + uid));
    const now = Date.now();
    if (current?.kind !== "password-reset" || current.uid !== uid || current.expiresAt.toMillis() <= now ||
        deleting.exists || profile.get("moderationStatus") === "blocked" ||
        (state?.epoch || "") !== ticket.epoch || (state?.enabled === true) !== ticket.mfa ||
        state?.credentialOperationUntil?.toMillis() > now) throw invalid();
    const validAfter = Math.floor(now / 1000);
    if (state?.enabled === true) {
      decryptSecret(uid, state.secret);
      // The app stores the first factor for TOTP accounts. Keep the second factor intact.
      tx.update(security, { passwordHash, epoch, validAfter, credentialState: "locking" });
    } else {
      tx.set(security, { enabled: false, epoch, validAfter, credentialState: "resetting",
        credentialOperationUntil: Timestamp.fromMillis(now + 120_000) });
    }
    tx.delete(ref);
  });
  try {
    if (ticket.mfa) {
      await lockFirebaseCredential(uid, epoch);
    } else {
      // Firebase invalidates refresh tokens on password change. A second epoch also
      // rejects any session started before the provider returned.
      await auth.updateUser(uid, { password });
      await db.runTransaction(async tx => {
        const state = (await tx.get(security)).data();
        if (state?.epoch !== epoch || state.credentialState !== "resetting") throw invalid();
        tx.set(security, { enabled: false, epoch: opaqueId(), validAfter: Math.floor(Date.now() / 1000) });
      });
    }
  } catch {
    // The provider may have committed the change even when its response was lost.
    console.error("[reset-mail] finalization failed");
    throw new SecurityError("Не удалось подтвердить смену пароля. Попробуйте войти с новым паролем. Если не получится, через две минуты запросите новое письмо.", "security/reset-incomplete", 503);
  }
  return { changed: true };
}
