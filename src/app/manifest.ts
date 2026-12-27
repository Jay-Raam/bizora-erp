import type { MetadataRoute } from "next"
import { APP_NAME } from "@/shared/app"

/** Lets a phone or computer install the app, with its own icon and window. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "Accounting, stock, people and payroll for every branch.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#00704e",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  }
}
