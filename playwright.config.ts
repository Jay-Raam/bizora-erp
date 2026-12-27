import { defineConfig, devices } from "@playwright/test"

/** Uses the production preview on its own port, or builds and starts one. */
const onGitHub = Boolean(process.env.CI)
const channel = onGitHub ? undefined : "msedge"

export default defineConfig({
  testDir: "e2e",
  // Checking a page for accessibility takes about a second, and some tests open thirty.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  forbidOnly: onGitHub,
  workers: 2,
  reporter: onGitHub ? "github" : "line",
  use: { baseURL: "http://localhost:3100", trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], channel, colorScheme: "light" },
    },
    { name: "phone", use: { ...devices["Pixel 7"], channel, colorScheme: "dark" } },
  ],
  webServer: {
    command: "pnpm preview",
    url: "http://localhost:3100/api/health",
    reuseExistingServer: !onGitHub,
    timeout: 240_000,
  },
})
