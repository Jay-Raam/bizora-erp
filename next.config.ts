import type { NextConfig } from "next"

/** Set by `pnpm package`, which makes the folder for a server. */
const packageVersion = process.env.KEEL_PACKAGE

/**
 * The public demo has a relay for the chat. Its address is no secret, and it takes only tickets
 * that the demo signed. Other installations set RELAY_URL themselves.
 */
const isDemo = process.env.APP_URL === "https://keel-demo-jay.vercel.app"

const nextConfig: NextConfig = {
  ...(isDemo && { env: { RELAY_URL: "wss://bizora-relay.keel-erp.workers.dev" } }),
  ...(packageVersion && {
    output: "standalone",
    // A page of the old version loads itself again when the server already has the new one.
    deploymentId: packageVersion.replace(/[^a-zA-Z0-9]/g, "-"),
  }),
  reactCompiler: true,
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" },
  // Company pages are made fresh for each request and never kept in a shared page cache.
  cacheComponents: false,
  // The API's types are registered once, when all their files load together. Reloading only the
  // changed file would register them twice, and every request would fail until a restart.
  experimental: { turbopackServerFastRefresh: false },
  // These load native code, so they stay outside the bundle.
  serverExternalPackages: [
    "@node-rs/argon2",
    "pg",
    "ioredis",
    "web-push",
    "ioredis-mock",
    "nodemailer",
    "pino",
  ],
  // Read while the app runs, so they have to go along to the server.
  outputFileTracingIncludes: {
    "/api/papers/*": ["./src/server/pdf/fonts/*.ttf"],
    "/api/statements": ["./src/server/pdf/fonts/*.ttf"],
    "/api/labels": ["./src/server/pdf/fonts/*.ttf"],
    // Pictures are drawn by native code. The build finds its first file, but not the ones that needs.
    "/api/**": ["./node_modules/.pnpm/@img+sharp-*/node_modules/@img/**/*"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=(), payment=()",
          },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
        ],
      },
    ]
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
}

export default nextConfig
