import type { Metadata, Viewport } from "next";
import "../styles/global.css";
import PwaInstallPrompt from "../components/PwaInstallPrompt";
import DashboardDataRoot from "../data/DashboardDataRoot";
import { HomeHrefProvider } from "../lib/homeHref";
import { showsLanding } from "../lib/landing";

export const viewport: Viewport = {
  themeColor: "#121212",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Figtree:ital,wght@0,300..900;1,300..900&family=Necto+Mono:wght@400&display=swap';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: "G-worker - A worker for Gmail",
  description: "Manage your G-worker.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "G-worker - A worker for Gmail",
  },
  openGraph: {
    type: "website",
    title: "G-worker - A worker for Gmail",
    description: "Self-hosted Gmail drafting agent: triage, grounded drafts, an independent judge, and a trace for every decision.",
  },
  twitter: { card: "summary_large_image" },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FONTS_URL} />
      </head>
      <body>
        <PwaInstallPrompt />
        <HomeHrefProvider value={(await showsLanding()) ? '/start' : '/'}>
          <DashboardDataRoot>{children}</DashboardDataRoot>
        </HomeHrefProvider>
      </body>
    </html>
  );
}
