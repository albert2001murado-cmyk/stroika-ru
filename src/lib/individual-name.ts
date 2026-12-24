// Shared between Next.js, the API and Expo. A spelling check is not proof of identity.
export const NAME_HINT = "Имя и фамилия кириллицей, например Иван Петров. Они будут видны в профиле.";
export const PROFILE_NAME_REQUIRED = "Укажите имя и фамилию кириллицей в настройках профиля, затем повторите попытку.";
const formatError = "Введите имя и фамилию кириллицей через пробел, без цифр и спецсимволов. Например, Иван Петров.";
const spellingError = "Проверьте имя и фамилию. Никнеймы и случайные наборы букв не подходят.";

// Cyrillic letters including Ё, Й, І and letters used in regional names.
// Do not use a fixed list of permitted names or require a Russian surname ending.
const word = /^[\u0400-\u0481\u048a-\u052f]{2,60}$/;
const placeholders = new Set([
  "админ", "администратор", "модератор", "поддержка", "техподдержка", "строва",
  "пользователь", "аноним", "гость", "никнейм", "никнэйм", "логин", "фамилия", "имя", "тест", "тестовый",
  "тестовая", "тестер", "проверка", "фейк", "заказчик", "исполнитель", "строитель", "ремонт",
  "бригада", "компания", "лучший", "лучшее", "супер", "крутой", "король", "босс", "гуру", "топ", "про",
  "привет", "команда", "сервис", "аккаунт", "безымянный", "неизвестный", "пример",
  "супермен", "ноунейм", "игрок", "геймер", "хакер", "анонимус", "никто", "мистер",
  "киллер", "человекпаук", "спайдермен", "бэтмен", "неважно", "спамер", "юзер", "юзернейм",
  "йцу", "фыв", "ячс", "абв", "ыва", "апр",
]);
const rows = ["йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю", "абвгдеёжзийклмнопрстуфхцчшщъыьэюя", "абвгдежзийклмнопрстуфхцчшщъыьэюя"];
const keyboard = rows.flatMap(row => [row, [...row].reverse().join("")]);
function implausible(value: string) {
  const part = value.toLowerCase();
  if (placeholders.has(part)) return true;
  if (/^(?:супер|мега|топ|про)(?:мастер|строитель|босс|игрок|герой|мен|мэн|кот|ник|килер)$/.test(part)) return true;
  if (/^(.)\1+$/.test(part) || /(.)\1\1/.test(part) || /^(.{2,5})\1{2,}$/.test(part)) return true;
  if (part.length >= 4 && keyboard.some(row => row.includes(part.slice(0, 4)) || row.includes(part.slice(-4)))) return true;
  if (/^[а-яё]+$/.test(part)) {
    if (/^[ьъ]|[ъ]$|[ьъ]{2}|[бвгджзйклмнпрстфхцчшщьъ]{6}|[аеёиоуыэюя]{5}/.test(part)) return true;
    if (part.length >= 3 && !/[аеёиоуыэюя]/.test(part)) return true;
    if (part.length >= 5 && new Set(part).size <= 2) return true;
  }
  return false;
}

export function individualNameError(input: unknown): string {
  if (typeof input !== "string" || input.length > 240) return formatError;
  const parts = input.normalize("NFC").replace(/^ +| +$/g, "").split(/ +/);
  if (parts.length !== 2 || parts.join(" ").length > 120 || !parts.every(part => word.test(part))) return formatError;
  const pair = parts.join(" ").toLowerCase().replace(/ё/g, "е");
  if (/^(?:ви бест|зе бест|тест тест|абра кадабра|темный рыцарь|человек паук|санта клаус|без имени|не скажу|просто я)$/.test(pair)) return spellingError;
  if (/^(?:черный|белый|красный|серый|дикий|одинокий|крутой|темный|ночной) (?:волк|кот|пес|лис|лев|тигр|ниндзя|дракон|ангел|рыцарь|охотник)$/.test(pair)) return spellingError;
  return parts.some(implausible) ? spellingError : "";
}

// Call only after validation. The same canonical spelling is used for all public aliases.
export function individualNameFields(input: string) {
  const [firstName, lastName] = input.normalize("NFC").trim().split(/ +/).map(part =>
    part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());
  const displayName = firstName + " " + lastName;
  return { displayName, name: displayName, representativeName: displayName, firstName, lastName };
}

export function nameAccountType(value: unknown): "ooo" | "ip" | "individual" {
  return value === "company" || value === "ooo" ? "ooo" : value === "ip" ? "ip" : "individual";
}

export function individualProfileError(profile: Record<string, unknown>) {
  if (nameAccountType(profile.accountType) !== "individual") return "";
  return individualNameError(profile.displayName || profile.name) ? PROFILE_NAME_REQUIRED : "";
}
