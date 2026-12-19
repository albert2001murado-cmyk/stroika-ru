// Shared by the website and Expo. A moderation rule, never an HTML renderer.
// User text is always rendered as React children or native <Text>.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", colon: ":", tab: " ", newline: " " };

export function reviewProbe(text: string) {
  // Bounded normalization for classification only. Preserve the original wording.
  let value = text.slice(0, 1000).normalize("NFKC").toLowerCase();
  for (let i = 0; i < 2; i++) {
    value = value.replace(/&(?:#x([a-f0-9]{1,6})|#([0-9]{1,7})|(amp|lt|gt|colon|tab|newline));?/gi,
      (match, hex, decimal, name) => {
        if (name) return ENTITIES[name.toLowerCase()] ?? match;
        const code = parseInt(hex || decimal, hex ? 16 : 10);
        return code <= 0x10ffff ? String.fromCodePoint(code) : match;
      })
      .replace(/%([0-9a-f]{2})/gi, (_, bytes) => String.fromCharCode(parseInt(bytes, 16)));
  }
  return value.normalize("NFKC").toLowerCase().replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "");
}

export function codeLike(value: string) {
  const compact = value.replace(/\s+/g, "");
  return /<\s*(?:\/?\s*[a-z][a-z0-9:-]*(?=[\s/>])|[!?])/i.test(value) ||
    /<\/?(?:script|iframe|svg|html|object|embed|img|style)|(?:java|vb)script:|data:text\/html/.test(compact) ||
    /\b(?:alert|prompt|confirm|eval)\s*\(|\b(?:window|document)\s*\.|\bon(?:load|error|click|focus)\s*=/.test(value);
}

export function reviewTextError(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 1000 || raw.trim().length < 3) {
    return "Напишите отзыв длиной от 3 до 1000 символов.";
  }
  const value = reviewProbe(raw);
  if (codeLike(value) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value + raw)) {
    return "Уберите код и разметку. В отзыве можно оставить только обычный текст.";
  }
  const letters = value.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2 || /^(?:context|xss|test|testing|тест|тестирование|проверка)$/.test(letters) ||
      /^(.)\1{5,}$/.test(letters) || /^(\S{2,24})(?:\s+\1){3,}[.!?]*$/.test(value.trim())) {
    return "Опишите, как прошла работа. Отзывы из цифр, тестовых слов или повторов не публикуются.";
  }
  return "";
}

export function reviewErrorMessage(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code === "permission-denied") return "Оставить отзыв сейчас нельзя. Проверьте аккаунт и публикацию.";
  if (code === "unauthenticated") return "Войдите в аккаунт заново.";
  if (error instanceof Error && ["already-exists", "resource-exhausted", "failed-precondition", "invalid-argument"].includes(code || "")) {
    return error.message.slice(0, 250);
  }
  return "Не удалось отправить отзыв. Проверьте соединение и повторите попытку.";
}
