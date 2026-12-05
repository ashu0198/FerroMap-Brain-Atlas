import { expect, test } from '@playwright/test';

const panel = (page, heading) => page.locator('section.panel').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'FerroMap Brain Atlas' })).toBeVisible();
});

test('loads with the default gene GPX4', async ({ page }) => {
  await expect(page.locator('.stage-hud').getByRole('heading', { level: 2 })).toHaveText('GPX4');
});

test('top-bar search on Enter opens the knowledge overlay for a region', async ({ page }) => {
  const search = page.getByRole('searchbox', { name: 'Search gene or brain region' });
  await search.fill('Hippocampus');
  await search.press('Enter');
  await expect(page.locator('.knowledge-overlay').getByRole('heading', { name: 'Hippocampus', exact: true })).toBeVisible();
});

test('clicking a highlighted region lists its ranked genes', async ({ page }) => {
  const regions = panel(page, 'Highlighted Regions');
  await regions.locator('.region-row--button').first().click();
  await expect(regions.locator('.region-detail__genes li').first()).toBeVisible();
  await expect(regions.locator('.region-detail__genes li b').first()).toHaveText(/^-?\d+\.\d{2}$/);
});

test('compare with ACSL4 shows a table', async ({ page }) => {
  const compare = panel(page, 'Compare');
  await compare.getByRole('combobox', { name: 'Compare with gene' }).fill('ACSL4');
  await compare.getByRole('button', { name: 'Compare' }).click();
  const table = compare.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'ACSL4' })).toBeVisible();
  await expect(table.locator('tbody tr').first()).toBeVisible();
});

test('show-on-DK-atlas toggles iron and enrichment', async ({ page }) => {
  const maps = page.getByRole('group', { name: 'Maps shown on the DK atlas' });
  const enrichment = maps.getByRole('button', { name: 'Gene enrichment' });
  const iron = maps.getByRole('button', { name: 'Iron (QSM)' });
  const legend = page.locator('.stage-footer .legend');

  await expect(enrichment).toHaveAttribute('aria-pressed', 'true');
  await expect(enrichment).toBeDisabled(); // the only active map cannot be turned off

  await iron.click();
  await expect(iron).toHaveAttribute('aria-pressed', 'true');
  await expect(legend).toContainText('Enrichment');
  await expect(legend).toContainText('Iron');

  await enrichment.click();
  await expect(enrichment).toHaveAttribute('aria-pressed', 'false');
  await expect(legend).toContainText('Iron');
  await expect(legend).not.toContainText('Enrichment');
  await expect(legend.locator('.legend__bar--iron')).toHaveCount(1);
});

test('CSV export downloads the region table', async ({ page }) => {
  const csv = page.getByRole('button', { name: 'CSV', exact: true });
  await expect(csv).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent('download'), csv.click()]);
  expect(download.suggestedFilename()).toBe('GPX4_regions.csv');
});

test('AI panel answers a gene query', async ({ page }) => {
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'FerroMap AI assistant' });
  await dialog.getByRole('searchbox', { name: 'Search the FerroMap knowledge base' }).fill('GPX4');
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
  const answers = dialog.locator('.ai-msg--assistant');
  await expect(answers).toHaveCount(2);
  await expect(answers.last()).toContainText('GPX4');
});
