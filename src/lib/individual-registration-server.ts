import { individualNameError, individualNameFields } from "./individual-name";
import { FieldValue, type DocumentData, type Firestore } from "@/lib/database/admin-values";
import type { Auth, UserRecord } from "firebase-admin/auth";
import { checkRegistrationCity, checkRegistrationEmail, ContactError, contactPhone, preparePhoneChange } from "./unique-phone-server";
import { normalizeRussianPhone } from "./phone";

export async function saveIndividualProfile(db: Firestore, auth: Auth, user: UserRecord, input: { phone?: unknown; displayName?: unknown; city?: unknown }, updateOnly = false) {
  const phone = contactPhone(input.phone);
  if (!updateOnly) checkRegistrationEmail(user.email);
  if (!user.email && user.phoneNumber !== phone) throw new ContactError("registration/identity", "Подтвердите вход в аккаунт.", 401);
  const city = typeof input.city === "string" ? input.city.trim() : "";
  if (city.length > 200) throw new ContactError("registration/invalid-profile", "Проверьте имя и город.", 400);
  return db.runTransaction(async transaction => {
    const current = await transaction.get(db.collection("users").doc(user.uid));
    const data = current.data();
    const registered = Boolean(data && (data.accountType || data.createdAt));
    if (!updateOnly && registered && (data?.accountType !== "individual" || normalizeRussianPhone(data?.phone) !== phone)) {
      throw new ContactError("registration/already-completed", "Аккаунт уже зарегистрирован. Войдите в него.");
    }
    if (!registered) {
      if (updateOnly) throw new ContactError("registration/missing-profile", "Сначала завершите регистрацию.", 409);
      const error = individualNameError(input.displayName);
      if (error) throw new ContactError("registration/invalid-name", error, 400);
      checkRegistrationCity(city);
    }
    const change = await preparePhoneChange(db, auth, transaction, user, phone);
    const now = FieldValue.serverTimestamp();
    const profile: DocumentData = registered ? { ...data!, uid: user.uid, phone, updatedAt: now } : {
      uid: user.uid, email: user.email?.trim().toLowerCase() || "", ...individualNameFields(String(input.displayName)),
      city, phone, accountType: "individual", companyName: "", photoURL: "", avatarUrl: "", avatarPath: "",
      verified: false, isVerified: false, verificationStatus: "unverified", verifiedAt: null, verifiedBy: "", createdAt: now, updatedAt: now,
    };
    change.apply();
    transaction.set(change.userRef, profile, { merge: true });
    return profile;
  });
}
