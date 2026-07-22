import type { Metadata, Viewport } from "next";
import "../styles/global.css";
import PwaInstallPrompt from "../components/PwaInstallPrompt";

export const viewport: Viewport = {
  themeColor: "#121212",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: "Plaintext Ops Dashboard",
  description: "Manage your Plaintext Ops agent.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "PTO",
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
        {children}
      </body>
    </html>
  );
}
