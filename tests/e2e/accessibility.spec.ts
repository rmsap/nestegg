import { expect, test } from "@playwright/test";

const paths = ["/", "/accounts", "/transactions", "/cash-flow", "/reports", "/budget", "/recurring", "/goals", "/investments", "/forecast",
  "/connections", "/settings", "/settings/sign-in", "/settings/categories", "/settings/merchants", "/settings/tags", "/settings/rules",
  "/settings/transactions", "/settings/data", "/settings/data/import"];

test("every page has one heading, named controls and no sideways scroll on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of paths) {
    await page.goto(path);
    const found = await page.evaluate(() => {
      const problems: string[] = [];
      const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (wide > 0) problems.push(`scrolls sideways by ${wide}`);
      const headings = document.querySelectorAll("h1").length;
      if (headings !== 1) problems.push(`${headings} main headings`);
      for (const element of document.querySelectorAll<HTMLElement>("a[href],button,input:not([type=hidden]),select,textarea,summary")) {
        if (!element.getClientRects().length || element.closest("[aria-hidden=true]")) continue;
        const labels = [...(element as HTMLInputElement).labels ?? []].map((label) => label.textContent).join("");
        const name = element.getAttribute("aria-label") || element.getAttribute("aria-labelledby") || element.textContent?.trim() ||
          element.getAttribute("title") || labels || element.getAttribute("placeholder");
        if (!name) problems.push(`no name: ${element.outerHTML.slice(0, 120)}`);
      }
      return problems;
    });
    expect(found, path).toEqual([]);
  }
});
