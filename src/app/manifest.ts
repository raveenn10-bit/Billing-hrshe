import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Harsh Apex Billing Studio",
    short_name: "Apex Billing",
    description: "Create professional A4 invoices, quotations and receipts.",
    start_url: "/",
    display: "standalone",
    background_color: "#f3f6fa",
    theme_color: "#061a3a",
    orientation: "portrait",
    icons: [
      { src: "/logo.webp", sizes: "512x512", type: "image/webp", purpose: "any" }
    ]
  };
}
