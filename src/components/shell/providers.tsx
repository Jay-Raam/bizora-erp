"use client"

import { ThemeProvider } from "next-themes"
import { NuqsAdapter } from "nuqs/adapters/next/app"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"

export function Providers({
  nonce,
  children,
}: {
  nonce?: string
  children: React.ReactNode
}) {
  return (
    <ThemeProvider
      attribute="class"
      nonce={nonce}
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <NuqsAdapter>
        <TooltipProvider>{children}</TooltipProvider>
      </NuqsAdapter>
      <Toaster position="top-center" />
    </ThemeProvider>
  )
}
