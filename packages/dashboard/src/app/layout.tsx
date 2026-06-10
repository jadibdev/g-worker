import type { Metadata } from "next";
import "../styles/global.css";

export const metadata: Metadata = {
  title: "Plaintext Ops Dashboard",
  description: "Manage your Plaintext Ops agent.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
