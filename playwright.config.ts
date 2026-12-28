import { defineConfig } from "@playwright/test";
import { join } from "node:path";

// A second run beside this one takes another pair of ports.
const port = Number(process.env.NESTEGG_TEST_PORT) || 3100;
const baseURL = `http://127.0.0.1:${port}`;
const dataDirectory = process.env.NESTEGG_TEST_DATA_DIR;
if (!dataDirectory) throw new Error("Run npm run test:e2e to create an isolated test database.");

const server = (port: number, directory: string, requirePassword = "", version = "") => ({
  command: `npm run seed:demo && npm start -- --port ${port}`,
  env: { NESTEGG_DATA_DIR: directory, NESTEGG_SECRET_KEY: "", NESTEGG_SCHEDULER: "0", NESTEGG_TODAY: "2026-11-15", NESTEGG_REQUIRE_PASSWORD: requirePassword, NESTEGG_VERSION: version },
  url: `http://127.0.0.1:${port}`,
  reuseExistingServer: false,
});

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: { baseURL, browserName: "chromium", trace: "retain-on-failure" },
  // The second server is for the sign-in specs, which lock the instance they run against.
  // The third runs as the container image does, with no password yet.
  webServer: [server(port, dataDirectory, "", "1.0.0"), server(port + 1, join(dataDirectory, "signin")), server(port + 2, join(dataDirectory, "first-run"), "1")],
});
