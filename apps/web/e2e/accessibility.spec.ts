/**
 * Dependency-free accessibility and keyboard-navigation acceptance checks.
 *
 * Verifies the behaviours that module journey specs do not cover:
 *  - no dangling ARIA references (aria-labelledby / aria-controls targets)
 *  - every interactive control has an accessible name
 *  - keyboard tab order reaches the primary controls with a VISIBLE focus ring
 *  - the authenticated tablist exposes a single selected tab
 *  - reduced-motion preference collapses animations instead of breaking layout
 *
 * No third-party accessibility library is used, so this spec adds no dependency.
 */
import { test, expect, type Page } from "@playwright/test";

const password = "e2e-accessibility-password";

async function registerWorkspace(page: Page) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.goto("/");
    await page.getByLabel("Your name").fill("A11y Owner");
    await page
      .getByLabel("Business or organization")
      .fill(`A11y Org ${Date.now()}`);
    await page
      .getByLabel("Work email")
      .fill(`a11y-${Date.now()}-${attempt}@example.com`);
    await page.getByLabel("Password").fill(password);
    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/auth/register" &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Create workspace/i }).click();
    const response = await responsePromise;
    if (response.status() === 201) {
      await expect(
        page.getByRole("heading", { name: /Manage your business/i }),
      ).toBeVisible({ timeout: 30_000 });
      return;
    }
    expect(response.status(), "registration must succeed or be throttled").toBe(
      429,
    );
    const retryAfter = Number(response.headers()["retry-after"] ?? 60);
    await page.waitForTimeout((retryAfter + 1) * 1000);
  }
  throw new Error(
    "Registration remained throttled after honoring Retry-After.",
  );
}

/** Every aria-labelledby / aria-controls value must resolve to a real element. */
async function findDanglingAriaReferences(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const dangling: string[] = [];
    for (const attribute of [
      "aria-labelledby",
      "aria-controls",
      "aria-describedby",
    ]) {
      for (const element of Array.from(
        document.querySelectorAll(`[${attribute}]`),
      )) {
        const ids = (element.getAttribute(attribute) ?? "")
          .split(/\s+/)
          .filter(Boolean);
        for (const id of ids) {
          if (!document.getElementById(id)) {
            dangling.push(
              `${element.tagName.toLowerCase()}<${attribute}="${id}">`,
            );
          }
        }
      }
    }
    return dangling;
  });
}

/** Visible, focusable controls that expose no accessible name at all. */
async function findUnnamedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      "button, a[href], input:not([type=hidden]), select, textarea";
    const unnamed: string[] = [];
    for (const element of Array.from(document.querySelectorAll(selector))) {
      if ((element as HTMLElement).closest("[aria-hidden=true]")) continue;
      const labelled =
        (element.getAttribute("aria-label") ?? "").trim() ||
        (element.getAttribute("aria-labelledby") ?? "").trim() ||
        (element.textContent ?? "").trim() ||
        (element as HTMLInputElement).title?.trim() ||
        (element.id &&
          document
            .querySelector(`label[for="${element.id}"]`)
            ?.textContent?.trim()) ||
        element.closest("label")?.textContent?.trim();
      if (!labelled) unnamed.push(element.outerHTML.slice(0, 120));
    }
    return unnamed;
  });
}

test("unauthenticated surface has no dangling ARIA or unnamed controls", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  expect(await findDanglingAriaReferences(page)).toEqual([]);
  expect(await findUnnamedControls(page)).toEqual([]);
  // Every form field is reachable by its visible label.
  for (const label of [
    "Your name",
    "Business or organization",
    "Work email",
    "Password",
  ]) {
    await expect(page.getByLabel(label)).toBeEditable();
  }
});

test("keyboard tab order reaches the primary action with a visible focus ring", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  // Walk the tab order until the submit button owns focus.
  let reached = false;
  for (let step = 0; step < 12 && !reached; step += 1) {
    await page.keyboard.press("Tab");
    reached = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      return active?.getAttribute("type") === "submit";
    });
  }
  expect(reached, "submit button is reachable by keyboard").toBe(true);
  const focusRing = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement;
    const style = getComputedStyle(active);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth || "0"),
      boxShadow: style.boxShadow,
    };
  });
  const hasRing =
    (focusRing.outlineStyle !== "none" && focusRing.outlineWidth > 0) ||
    (focusRing.boxShadow !== "none" && focusRing.boxShadow !== "");
  expect(hasRing, "focused control shows a visible focus indicator").toBe(true);
});

test("authenticated workspace has no dangling ARIA and one selected tab", async ({
  page,
}) => {
  await registerWorkspace(page);
  const tablist = page.getByRole("tablist", { name: "Business modules" });
  await expect(tablist).toBeVisible();
  await expect(tablist.getByRole("tab", { selected: true })).toHaveCount(1);
  for (const tab of await tablist.getByRole("tab").all()) {
    await expect(tab).toHaveAttribute("aria-controls", "business-panel");
  }
  const dangling = await findDanglingAriaReferences(page);
  expect(dangling).toEqual([]);
  // No visible, focusable control may be left without an accessible name.
  expect(await findUnnamedControls(page)).toEqual([]);
});

test("reduced motion keeps the workspace usable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Create your workspace" }),
  ).toBeVisible();
  // The auth form must still be fully visible with motion disabled.
  await expect(
    page.getByRole("button", { name: /Create workspace/i }),
  ).toBeVisible();
  const animationDurations = await page.evaluate(() => {
    const root = document.querySelector(
      ".auth-layout, .form-card",
    ) as HTMLElement;
    const style = getComputedStyle(root);
    return style.animationDuration;
  });
  // The global reduced-motion rule collapses durations to 0.01ms, which the
  // browser may serialize either as "0.01ms" or as the equivalent "1e-05s".
  expect(animationDurations).toMatch(/0\.01ms|1e-05s|0s/);
});
