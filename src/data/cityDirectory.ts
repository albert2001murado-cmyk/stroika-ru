// cities.json is an adapted subset of HFLabs / DaData (https://github.com/hflabs/city)
// grouped by region, with additional localities. Dataset: CC BY-SA 4.0
// https://creativecommons.org/licenses/by-sa/4.0/
import regions from "./cities.json";
import { cityError } from "../lib/contact-validation";
import { normalizeLocation, locationMatchesFilter } from "./nizhnyNovgorodLocations";

const featured = [
  "Нижний Новгород",
  "Москва",
  "Санкт-Петербург",
  "Казань",
  "Самара",
  "Екатеринбург",
  "Новосибирск",
  "Краснодар",
  "Ростов-на-Дону",
  "Уфа",
  "Пермь",
  "Челябинск",
];
const places = Object.entries(regions).flatMap(([region, names]) =>
  names.map((name) => ({
    name,
    region,
    key: normalizeLocation(name),
  })),
);
const counts = new Map<string, number>();
for (const { key } of places) counts.set(key, (counts.get(key) ?? 0) + 1);

export type CityOption = { name: string; region: string; value: string; key: string };
const directory: CityOption[] = places
  .map(({ name, region, key }) => {
    const value = counts.get(key)! > 1 ? `${name}, ${region}` : name;
    return { name, region: region === name ? "" : region, value, key: normalizeLocation(value) };
  })
  .sort((a, b) => {
    const rank = (city: string) => (featured.includes(city) ? featured.indexOf(city) : featured.length);
    return rank(a.name) - rank(b.name) || a.value.localeCompare(b.value, "ru");
  });
const byKey = new Map(directory.map((item) => [item.key, item]));
export function cityOptions(extra: readonly string[] = []) {
  const more = new Map<string, CityOption>();
  for (const raw of extra) {
    if (cityError(raw)) continue;
    const value = raw.trim();
    const key = normalizeLocation(value);
    if (byKey.has(key) || counts.has(key) || more.has(key)) continue;
    more.set(key, { value, name: value, key, region: "" });
  }
  return more.size ? [...directory, ...more.values()] : directory;
}

export function suggestCities(options: CityOption[], query: string) {
  const text = normalizeLocation(query);
  if (!text) return options.slice(0, 12);
  const rank = (item: CityOption) => (item.key === text ? 0 : item.key.startsWith(text) ? 1 : 2);
  return options
    .filter((item) => item.key.includes(text))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 20);
}

// Prefer the publication's own city. Street names in a different city must not match.
export function matchesCity(
  item: { city?: unknown; district?: unknown; address?: unknown; location?: { address?: unknown } | null },
  filter: string,
) {
  if (!filter.trim()) return true;
  const key = normalizeLocation(filter);
  const city = typeof item.city === "string" ? item.city.trim() : "";
  const extra = [item.district, item.address, item.location?.address].filter(Boolean).join(", ");
  const selected = byKey.get(key);
  if (!city || cityError(city)) return locationMatchesFilter(extra, filter);
  if (normalizeLocation(city) === key) return true;
  if (selected && selected.value !== selected.name) {
    return (
      locationMatchesFilter(city, selected.name) &&
      (locationMatchesFilter(city, selected.region) ||
        (normalizeLocation(city) === normalizeLocation(selected.name) &&
          locationMatchesFilter(extra, selected.region)))
    );
  }
  if (byKey.has(normalizeLocation(city)) && selected) return false;
  return locationMatchesFilter(city, filter);
}
