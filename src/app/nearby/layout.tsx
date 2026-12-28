import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import Header from "@/components/Header";
import SiteFooter from "@/components/SiteFooter";
import PhoneMigrationPrompt from "@/components/PhoneMigrationPrompt";
import { BRAND_NAME, SITE_URL } from "@/lib/brand";


export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#0057ff",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: BRAND_NAME,
  title: "Строва — строительные услуги",
  description: "Доска объявлений для строительных услуг, ремонта и спецтехники.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND_NAME, statusBarStyle: "default" },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    siteName: BRAND_NAME,
    title: "Строва — строительные услуги",
    description: "Материалы, спецтехника, мастера и заказчики — всё для стройки в одном месте.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru" data-scroll-behavior="smooth">
      <body>
        <AuthProvider>
          <Header />
          <PhoneMigrationPrompt />
          {children}
          <SiteFooter />
        </AuthProvider>
      </body>
    </html>
  );
}
