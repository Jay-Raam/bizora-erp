"use client"

import type { TypedDocumentNode } from "@graphql-typed-document-node/core"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { callApi, messageOf } from "./api"

/** Runs a change from a button: says that it worked or why not, then loads fresh data. */
export function useChange<Result, Variables>(
  document: TypedDocumentNode<Result, Variables>,
  done: string
) {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (variables: Variables) => callApi(document, variables),
    onSuccess: async () => {
      toast.success(done)
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
}

/** After a change, loads the lists and the server's part of the page again. */
export function useRefresh() {
  const queries = useQueryClient()
  const router = useRouter()
  return async () => {
    router.refresh()
    await queries.invalidateQueries()
  }
}
