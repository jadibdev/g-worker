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
  title: "PlainTextOps G-worker",
  description: "Manage your PlainTextOps G-worker.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "PlainTextOps G-worker",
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





