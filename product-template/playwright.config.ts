// Browser tests (ADR-0024 in tjgionet/minimum-viable-factory). Owner-added: the factory never changes this file.
// Playwright starts the app with `npm start` on PORT and runs tests/**/*.spec.ts in headless Chromium, at a phone's
// width, because people use phones. Every test saves screenshots; CI uploads them
// with the report, so the owner can see the design.
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  forbidOnly: true,
  retries: 0,
  // GitHub's runner has four processors; Playwright would use half of them.
  ...(process.env["CI"] ? { workers: 4 } : {}),
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    screenshot: "on",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] } },
    // Touch is on at desktop size too: touch-screen laptops exist, and a test may tap at any size.
    { name: "desktop", use: { ...devices["Desktop Chrome"], hasTouch: true } },
  ],
  webServer: {
    command: "npm start",
    url: `http://127.0.0.1:${PORT}/`,
    env: { PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
