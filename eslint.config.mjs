import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"

/** The architecture rules of this project, checked on every pull request. */

const noServerActions = {
  selector: "ExpressionStatement[directive='use server']",
  message:
    "Server Actions are not used. Add a GraphQL operation, so all data has one guarded door.",
}
const onlyShadcn = {
  selector:
    "JSXOpeningElement[name.name=/^(button|input|select|textarea|table|dialog)$/]",
  message: "Use the shadcn component from @/components/ui.",
}
const banImports = (...patterns) => ["error", { patterns }]

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", noServerActions, onlyShadcn],
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    files: ["src/{features,components,stores,lib}/**"],
    rules: {
      "no-restricted-imports": banImports({
        group: ["@/server/*", "**/server/**"],
        message: "Screens reach the server only through the API in @/lib/api.",
      }),
    },
  },
  {
    files: ["src/shared/**"],
    rules: {
      "no-restricted-imports": banImports({
        group: [
          "@/server/*",
          "@/features/*",
          "@/components/*",
          "@/lib/*",
          "react",
          "next/*",
        ],
        message: "Shared rules must work on their own, in the browser and on the server.",
      }),
    },
  },
  {
    files: ["src/server/modules/**"],
    rules: {
      "no-restricted-imports": banImports({
        regex: "^\\.\\./(?!\\.\\.).+\\.(repository|graphql)$",
        message:
          "Use the other module's service. Its queries and API are its own business.",
      }),
    },
  },
  globalIgnores([
    ".next/**",
    ".local/**",
    "next-env.d.ts",
    // Written by the shadcn CLI, so not edited here.
    "src/components/ui/**",
    "src/hooks/use-mobile.ts",
    // Written by the API generator.
    "src/graphql/generated/**",
  ]),
])

export default eslintConfig
