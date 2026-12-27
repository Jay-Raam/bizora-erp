import { mkdirSync, writeFileSync } from "node:fs"
import { lexicographicSortSchema, printSchema } from "graphql"
import { schema } from "@/server/graphql/schema"

/** Saves the API's shape as text, so that changes to it are seen in review. */
mkdirSync("src/graphql/generated", { recursive: true })
writeFileSync(
  "src/graphql/generated/schema.graphql",
  `${printSchema(lexicographicSortSchema(schema))}\n`
)
