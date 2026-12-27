"use client"

import { useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ProofDialog } from "@/features/auth/proof-dialog"
import { ApiError } from "@/lib/api"

/** Give it a different `key` for each organisation, so nothing loaded for one is shown in another. */
export function ApiProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            // Only connection problems are worth another try. A clear "no" is not.
            retry: (count, error) =>
              count < 2 && error instanceof ApiError && error.code === "OFFLINE",
          },
        },
      })
  )
  return (
    <QueryClientProvider client={client}>
      {children}
      <ProofDialog />
    </QueryClientProvider>
  )
}
