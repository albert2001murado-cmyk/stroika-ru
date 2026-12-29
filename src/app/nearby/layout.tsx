import type { ReactNode } from "react";

// The root layout already provides authentication, navigation and the footer.
export default function NearbyLayout({ children }: { children: ReactNode }) {
  return children;
}
