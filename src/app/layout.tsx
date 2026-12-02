import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Harsh Apex Billing",
  description: "Professional invoices and quotations by Harsh Apex Digital Solutions",
  manifest: "/manifest.webmanifest",
  applicationName: "Harsh Apex Billing Studio",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Apex Billing",
  },
  icons: {
    icon: "/logo.webp",
    apple: "/logo.webp",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#061a3a",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
