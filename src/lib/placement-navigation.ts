import { isFreeCatalog, type FreeCatalog } from "./free-placement";

export function placementPath(kind: "listing" | "request", catalog?: FreeCatalog | null) {
  const page = kind === "listing" ? "/post/new" : "/requests/new";
  return catalog ? page + "?catalog=" + catalog : page;
}

export function placementAuthLink(kind: "listing" | "request", catalog?: FreeCatalog | null) {
  return "/auth?mode=login&next=" + encodeURIComponent(placementPath(kind, catalog));
}

// Only internal, known destinations may be resumed after login or the second factor.
export function authDestination(search: string) {
  const next = new URLSearchParams(search).get("next") || "";
  if (/^\/(messages\/new-group|profile\/security|delete-account|join\/[a-f\d]{32})$/i.test(next)) return next;
  const [path, query] = next.split("?");
  if (path !== "/post/new" && path !== "/requests/new") return "/";
  const catalog = new URLSearchParams(query).get("catalog");
  return placementPath(path === "/post/new" ? "listing" : "request", isFreeCatalog(catalog) ? catalog : null);
}
