import { expect, test } from "@playwright/test";

test("replans offline and restores the sale after reload", async ({ page, context }) => {
  await page.goto("/");
  await page.getByRole("button", {name: "Try a fictional sale"}).click();
  await expect(page.getByTestId("active-lots")).toHaveText("23 active lots");
  await expect(page.getByText(/2 September 2026/)).toHaveCount(0);
  const team = page.locator("[data-team-lot]");
  await expect(team).toHaveCount(8);
  await context.setOffline(true);
  await page.locator('[data-team-lot="1"] [data-action="set-unavailable"]').click();
  await expect(page.locator('[data-unavailable-lot="1"]')).toBeVisible();
  await expect(team).toHaveCount(8);
  await team.first().locator('[data-action="set-bought"]').click();
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator('[data-team-source="bought"]')).toHaveCount(1);
  await expect(page.locator('[data-unavailable-lot="1"]')).toBeVisible();
  await page.locator('[data-unavailable-lot="1"] [data-action="undo-status"]').click();
  await expect(page.locator('[data-team-lot="1"]')).toBeVisible();
});
