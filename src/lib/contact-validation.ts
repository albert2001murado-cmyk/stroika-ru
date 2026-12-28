export function emailError(input: unknown): string | null {
  const email = typeof input === "string" ? input.trim() : "";
  if (!email) return "Укажите электронную почту";
  const [name, domain, ...extra] = email.split("@");
  if (
    extra.length ||
    !domain ||
    !name ||
    name.length > 64 ||
    email.length > 254 ||
    /[\s\x00-\x1f\x7f<>,;:"\\()[\]]/u.test(email) ||
    /^\.|\.$|\.\./.test(name) ||
    !domain.includes(".") ||
    domain.split(".").some((label) => !/^[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?$/u.test(label)) ||
    !/\p{L}/u.test(domain.slice(domain.lastIndexOf(".") + 1))
  ) {
    return "Введите адрес в формате name@example.ru";
  }
  return null;
}

export function cityError(input: unknown): string | null {
  const city = typeof input === "string" ? input.trim() : "";
  if (!city) return "Укажите город или населённый пункт";
  if (
    city.length > 120 ||
    !/\p{L}.*\p{L}/u.test(city) ||
    !/^[\p{L}\p{M}\d .,()'’–—/-]+$/u.test(city) ||
    /^вся россия$/i.test(city)
  ) {
    return "Введите название населённого пункта";
  }
  return null;
}
