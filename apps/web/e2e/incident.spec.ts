import { expect, test } from "@playwright/test";

test("an engineer signs in, sees a stale approval voided, then resolves both faults", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  const scenario = page.getByRole("button", { name: /Checkout 5xx spike/ });
  await scenario.click();
  await expect(page.getByText("Approver key needed")).toBeVisible();

  await page.getByRole("button", { name: "Enter approver key" }).click();
  await page.getByLabel("Approver key").fill("e2e-approver-key-0123456789");
  await page.getByRole("button", { name: "Use", exact: true }).click();
  await expect(page.getByText("approver: e2e")).toBeVisible();

  await scenario.click();
  await expect(page).toHaveURL(/\/incidents\/INC-/);
  const timeline = page.getByRole("list").filter({ hasText: "Alert:" });
  await expect(page.getByText(/Proposal INC-\S+-p1 · awaiting approval/)).toBeVisible();

  // A judge breaks something else: the approval the engineer was about to give no longer counts.
  await page.getByRole("button", { name: "redis-latency" }).click();
  await expect(timeline.getByText(/Fault injected/)).toBeVisible();
  await page.getByRole("button", { name: "Approve and execute" }).click();
  await expect(timeline.getByText("voided", { exact: true })).toBeVisible();
  await expect(timeline.getByText(/e2e approved/)).toHaveCount(0);

  await expect(page.getByText(/Proposal INC-\S+-p2 · awaiting approval/)).toBeVisible();
  await page.getByRole("button", { name: "Approve and execute" }).click();
  await expect(page.getByText(/Proposal INC-\S+-p3 · awaiting approval/)).toBeVisible();
  await page.getByRole("button", { name: "Approve and execute" }).click();
  await expect(page.getByText("Resolved and learned")).toBeVisible();
  await expect(timeline.getByText(/e2e approved INC-\S+-p3/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("every page loads, and losing the API is shown", async ({ page }) => {
  for (const [path, heading] of [["/memory", /memory/i], ["/learning", /does it learn/i], ["/simulator", /simulator/i]] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  await page.route("**/api/health", (r) => r.abort());
  await page.goto("/");
  await expect(page.getByText(/Can't reach the REWIND API/)).toBeVisible();
});
