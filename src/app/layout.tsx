import type { Metadata, Viewport } from "next"
import { headers } from "next/headers"
import { Providers } from "@/components/shell/providers"
import { APP_NAME } from "@/shared/app"
import "./globals.css"

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: "Accounting, stock, people and payroll for every branch.",
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eef3f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1110" },
  ],
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Reading the nonce also makes every page fresh, which the security policy needs.
  const nonce = (await headers()).get("x-nonce") ?? undefined
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <body>
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  )
}
