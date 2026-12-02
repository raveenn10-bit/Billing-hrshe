import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Harsh Apex Billing",
  description: "Professional invoices and quotations by Harsh Apex Digital Solutions",
  manifest: "/manifest.webmanifest",
  formatDetection: { telephone: false },
  applicationName: "Harsh Apex Billing Studio",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Apex Billing",
  },
  icons: {
    icon: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }, { url: "/logo.webp" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover", // full-screen home-screen app on notched phones
  themeColor: "#061a3a",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
