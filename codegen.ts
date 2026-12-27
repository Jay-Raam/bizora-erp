import type { CodegenConfig } from "@graphql-codegen/cli"

/** Makes typed queries for the screens, and the list of queries that production accepts. */
const config: CodegenConfig = {
  schema: "src/graphql/generated/schema.graphql",
  documents: "src/graphql/operations/*.graphql",
  generates: {
    "src/graphql/generated/": {
      preset: "client",
      presetConfig: {
        persistedDocuments: { hashAlgorithm: "sha256" },
        fragmentMasking: false,
      },
      config: {
        useTypeImports: true,
        enumsAsTypes: true,
        scalars: {
          DateTime: "string",
          Day: "string",
          ID: "string",
          Paise: "number",
          Quantity: "number",
          Cell: "string | number | null",
          RuleDocument: "unknown",
          PayRuleDocument: "unknown",
          ProfileDocument: "unknown",
        },
      },
    },
  },
}

export default config
