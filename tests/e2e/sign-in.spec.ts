import { expect, test, type Page } from "@playwright/test";

// A separate seeded instance, because these tests lock it.
const locked = `http://127.0.0.1:${(Number(process.env.NESTEGG_TEST_PORT) || 3100) + 1}`;
test.use({ baseURL: locked });
test.describe.configure({ mode: "serial" });

const first = "correct horse battery";
const second = "another long password";

async function signIn(page: Page, password: string) {
  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("responses carry the security headers", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("same-origin");
  expect(headers["x-frame-options"]).toBe("DENY");
  for (const part of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-src https://cdn.plaid.com"]) {
    expect(headers["content-security-policy"]).toContain(part);
  }
});

test("claim, sign out, wrong password, sign in to the asked page and change the password", async ({ page, browser }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });

  await page.goto("/sign-in");
  await expect(page).toHaveURL(`${locked}/`);
  await page.getByRole("link", { name: "Set a password" }).click();

  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password, at least 10 characters").fill(first);
  await page.getByLabel("Confirm password").fill(first);
  await page.getByRole("button", { name: "Turn on sign-in" }).click();
  await expect(page.getByRole("status")).toHaveText("Sign-in is on");
  await expect(page.getByRole("heading", { name: "Signed-in devices" })).toBeVisible();
  const cookie = (await page.context().cookies()).find((item) => item.name === "nestegg-session");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/", secure: false });

  // A form left open in this tab must do nothing once the session is gone.
  const stale = await page.context().newPage();
  await stale.goto("/budget?add=1");
  await stale.getByLabel("Category name").fill("Written while signed out");

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);

  await stale.getByRole("button", { name: "Add category" }).click();
  await expect(stale).toHaveURL(/\/sign-in\?next=/);

  await page.goto("/budget?month=2026-11");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fbudget%3Fmonth%3D2026-11$/);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await signIn(page, "not the password");
  await expect(page.getByRole("alert").filter({ hasText: "Could not sign in" })).toBeVisible();
  await signIn(page, first);
  await expect(page).toHaveURL(/\/budget\?month=2026-11$/);
  await expect(page.getByRole("heading", { name: "Budget", level: 1 })).toBeVisible();
  await expect(page.getByText("Written while signed out")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();

  const other = await browser.newContext({ baseURL: locked });
  const phone = await other.newPage();
  await phone.goto("/accounts");
  await signIn(phone, first);
  await expect(phone.getByRole("heading", { name: "Cash", exact: true })).toBeVisible();

  await page.goto("/settings/sign-in");
  await expect(page.getByRole("button", { name: /^Sign out .* on / })).toHaveCount(2);
  await page.getByLabel("Current password").fill(first);
  await page.getByLabel("New password, at least 10 characters").fill(second);
  await page.getByLabel("Confirm new password").fill(second);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("status")).toHaveText("Password changed. Other devices are signed out");
  await expect(page.getByRole("button", { name: /^Sign out .* on / })).toHaveCount(1);
  await phone.reload();
  await expect(phone).toHaveURL(/\/sign-in\?next=%2Faccounts$/);

  await signIn(phone, second);
  await expect(phone.getByRole("heading", { name: "Cash", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Sign out other devices" }).click();
  await expect(page.getByRole("status")).toHaveText("Other devices are signed out");
  await phone.reload();
  await expect(phone.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await other.close();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
  await page.getByRole("button", { name: /this device$/ }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(violations).toEqual([]);
});
