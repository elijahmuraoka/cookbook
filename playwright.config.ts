import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.COOKBOOK_TEST_URL ?? "http://127.0.0.1:3416";
const executablePath = process.env.COOKBOOK_CHROMIUM_PATH;

export default defineConfig({
  testDir: "./tests",
  testMatch: "*.spec.ts",
  workers: 1,
  timeout: 75000,
  reporter: "list",
  outputDir: process.env.COOKBOOK_TEST_OUTPUT || "test-results",
  use: { baseURL, launchOptions: executablePath ? { executablePath } : undefined, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
