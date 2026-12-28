import { expect, test, type Page } from "@playwright/test";

const widget = (page: Page, name: string) => page.locator("main").getByRole("region", { name, exact: true });
const glance = (page: Page) => page.getByRole("list", { name: "Month at a glance" });
const overflow = (page: Page) => page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
const amount = /-?\$[\d,]+\.\d\d/;

async function figure(page: Page, label: string) {
  return (await glance(page).getByRole("listitem").filter({ hasText: label }).innerText()).match(amount)![0];
}

test("the overview shows the month and what needs attention, with figures that match their pages", async ({ page }) => {
  const started = Date.now();
  await page.goto("/");
  await expect(widget(page, "Needs attention")).toBeVisible();
  console.log(`overview loaded in ${Date.now() - started} ms`);
  for (const name of ["Spending", "Net worth", "Budget", "Cash flow", "Recent transactions", "Upcoming bills", "Goals", "Investments", "Debt"]) {
    await expect(widget(page, name)).toBeVisible();
  }
  await expect(page.getByText("This could not be loaded")).toHaveCount(0);

  const net = await figure(page, "Net worth");
  const left = await figure(page, "Left to spend");
  const spent = await figure(page, "spending");
  const invested = (await widget(page, "Investments").innerText()).match(amount)![0];
  const owed = (await widget(page, "Debt").innerText()).match(amount)![0];

  await glance(page).getByRole("link", { name: /spending/i }).click();
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  await expect(page.locator("dl[aria-label=Totals]")).toContainText(spent);
  await page.goto("/accounts?range=1M");
  await expect(page.getByRole("region", { name: "Net worth" })).toContainText(net);
  await page.goto("/budget");
  await expect(page.getByRole("region", { name: "Summary" }).or(page.locator("main")).first()).toContainText(left.replace("-", ""));
  await page.goto("/investments");
  await expect(page.getByRole("region", { name: "Value" })).toContainText(invested);
  await page.goto("/goals?tab=paydown");
  await expect(page.locator("main")).toContainText(owed);
});

test("needs attention opens the records it counts", async ({ page }) => {
  await page.goto("/");
  const link = widget(page, "Needs attention").getByRole("link", { name: /to review/ });
  const count = (await link.innerText()).match(/\d+/)![0];
  await link.click();
  await expect(page).toHaveURL(/review=needs/);
  await expect(page.locator("dl[aria-label=Totals]")).toContainText(count);
});

test("widgets can be hidden, moved by button and by drag, and reset", async ({ page }) => {
  await page.goto("/");
  const order = () => page.locator("[data-widget]").evaluateAll((list) => list.map((item) => item.getAttribute("data-widget")));
  const initial = await order();
  await page.getByRole("link", { name: "Customize" }).click();
  const dialog = page.getByRole("dialog", { name: "Customize overview" });
  await dialog.getByRole("switch", { name: "Show Debt" }).press("Space");
  await dialog.getByRole("button", { name: "Move Recent transactions up" }).click();
  await dialog.getByRole("listitem", { name: "Investments" }).dragTo(dialog.getByRole("listitem", { name: "Needs attention" }));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(widget(page, "Debt")).toHaveCount(0);
  await page.reload();
  expect(await order()).toEqual(["transactions", "spending", "netWorth", "cashFlow", "investments", "attention", "budget", "bills", "goals"]);

  await page.getByRole("link", { name: "Customize" }).click();
  await dialog.getByRole("button", { name: "Reset to default" }).click();
  await expect(widget(page, "Debt")).toBeVisible();
  expect(await order()).toEqual(initial);
});

test("spending compares with last month or the six-month average", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("group", { name: "Spending by day, November 2026 against October 2026" })).toBeVisible();
  await widget(page, "Spending").getByRole("link", { name: "6-month average" }).click();
  await expect(page.getByRole("group", { name: "Spending by day, November 2026 against the 6-month average" })).toBeVisible();
  await page.getByRole("link", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/compare=average/);
  await expect(page).toHaveURL(/month=2026-10/);
});

test("on a phone the overview is one column with what needs attention first", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const top = async (name: string) => (await widget(page, name).boundingBox())!.y;
  expect(await top("Needs attention")).toBeLessThan(await top("Spending"));
  expect(await top("Spending")).toBeLessThan(await top("Budget"));
  expect(await overflow(page)).toBe(0);
  await page.getByRole("button", { name: "Search everything" }).click();
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  expect(await overflow(page)).toBe(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("search opens from the keyboard and the rail, finds records and pages, and returns focus", async ({ page }) => {
  await page.goto("/");
  const rail = page.getByRole("button", { name: "Search everything" });
  const dialog = page.getByRole("dialog", { name: "Search" });
  const input = dialog.getByRole("combobox", { name: "Search everything" });
  await rail.click();
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(rail).toBeFocused();

  await page.keyboard.press("Control+k");
  await input.fill("high-yield");
  const account = dialog.getByRole("option", { name: /High-yield savings/ });
  await expect(account).toHaveAttribute("aria-selected", "true");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/accounts\/2$/);
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press("Control+k");
  await input.fill("sync all");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/accounts\?notice=Synced/);
  await expect(page.getByRole("status")).toContainText("Synced");

  await page.keyboard.press("Control+k");
  await input.fill("add rule");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/settings\/rules\?add=1$/);
});

test("g then a letter goes to a page, but not while typing", async ({ page }) => {
  await page.goto("/");
  await expect(widget(page, "Needs attention")).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/transactions$/);
  const search = page.getByRole("searchbox", { name: "Search" });
  await search.click();
  await page.keyboard.type("gb");
  await expect(search).toHaveValue("gb");
  await expect(page).toHaveURL(/\/transactions$/);
  await search.blur();
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/budget$/);
});

test("the monthly review pages through a finished month", async ({ page }) => {
  await page.goto("/review");
  await expect(page.getByRole("heading", { name: "Monthly review" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Review month" })).toContainText("October 2026");
  await expect(page.getByRole("region", { name: "In and out" })).toContainText("average");
  for (const name of ["Budget", "Categories", "New", "Net worth", "To review"]) {
    await page.getByRole("link", { name: "Next", exact: true }).click();
    await expect(page.getByRole("region", { name, exact: true }).first()).toBeVisible();
  }
  await page.getByRole("button", { name: "Finish review" }).click();
  await expect(page.getByRole("status")).toHaveText("October 2026 review finished");
});
