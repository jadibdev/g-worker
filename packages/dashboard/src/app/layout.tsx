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
  description: "Manage your Plaintext Ops G-worker.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "G-worker - A worker for Gmail",
  },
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
