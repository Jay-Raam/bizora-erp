import type { TypedDocumentNode } from "@graphql-typed-document-node/core"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { callApi } from "./api"
import { useHydrated } from "./use-hydrated"

/** The name of a query, such as "Accounts". Together with its variables it names the cached answer. */
export function queryName(document: TypedDocumentNode<unknown, never>): string {
  const [definition] = document.definitions
  return (definition.kind === "OperationDefinition" && definition.name?.value) || "query"
}

/**
 * Loads one of the queries in src/graphql/operations.
 *
 * `keepPrevious` leaves the old answer on screen while the next one loads. Use it only for lists.
 * On a page about one record it would show the wrong record, and someone could act on it.
 */
export function useApi<Result, Variables>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  {
    keepPrevious = false,
    enabled = true,
    ...options
  }: {
    enabled?: boolean
    refetchInterval?: number
    keepPrevious?: boolean
  } = {}
) {
  const name = queryName(document as TypedDocumentNode<unknown, never>)
  const isHydrated = useHydrated()
  return useQuery({
    queryKey: isHydrated ? [name, variables] : ["not hydrated yet", name],
    enabled: enabled && isHydrated,
    queryFn: () => callApi(document, variables),
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    ...options,
  })
}
