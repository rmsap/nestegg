import { defineConfig } from "@playwright/test";
import { join } from "node:path";

const baseURL = "http://127.0.0.1:3100";
const dataDirectory = process.env.NESTEGG_TEST_DATA_DIR;
if (!dataDirectory) throw new Error("Run npm run test:e2e to create an isolated test database.");

const server = (port: number, directory: string) => ({
  command: `npm run seed:demo && npm start -- --port ${port}`,
  env: { NESTEGG_DATA_DIR: directory, NESTEGG_SECRET_KEY: "", NESTEGG_SCHEDULER: "0", NESTEGG_TODAY: "2026-11-15" },
  url: `http://127.0.0.1:${port}`,
  reuseExistingServer: false,
});

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: { baseURL, browserName: "chromium", trace: "retain-on-failure" },
  // The second server is for the sign-in specs, which lock the instance they run against.
  webServer: [server(3100, dataDirectory), server(3101, join(dataDirectory, "signin"))],
});
