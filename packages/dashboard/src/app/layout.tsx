import type { Metadata, Viewport } from "next";
import "../styles/global.css";
import PwaInstallPrompt from "../components/PwaInstallPrompt";
import DashboardDataRoot from "../data/DashboardDataRoot";

export const viewport: Viewport = {
  themeColor: "#121212",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <PwaInstallPrompt />
        <DashboardDataRoot>{children}</DashboardDataRoot>
      </body>
    </html>
  );
}
