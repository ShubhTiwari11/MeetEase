import { expect, test } from '@playwright/test';

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL || 'demo@meetease.ai';
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD || 'DemoPass123!';

test('landing page explains the product and exposes auth entry points', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: /sign in/i }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /get started|create|start free/i }).first()).toBeVisible();
  await expect(page).toHaveTitle(/MeetEase/i);
});

test('seeded user signs in, sees real analytics, and browses the library', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();

  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
  // Seeded data is real: the demo account owns at least one completed meeting.
  await expect(page.getByText(/Recent meetings/i)).toBeVisible();

  await page.getByRole('link', { name: /^Meetings$/i }).first().click();
  await expect(page).toHaveURL(/\/library/);
  await expect(page.getByRole('heading', { name: /^Meetings$/i })).toBeVisible();
  await expect(page.getByText(/Q4 Product Launch/i).first()).toBeVisible();

  await page.getByText(/Q4 Product Launch/i).first().click();
  await expect(page).toHaveURL(/\/meetings\//);
  await expect(page.getByRole('tab', { name: /^Transcript/i })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Summary/i })).toBeVisible();
});

test('invalid credentials produce a visible error instead of a session', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('nobody@meetease.ai');
  await page.getByLabel('Password', { exact: true }).fill('WrongPassword123');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByText(/invalid email or password/i)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('protected routes redirect anonymous visitors to login with a return path', async ({ page }) => {
  await page.goto('/library');
  await expect(page).toHaveURL(/\/login\?next=%2Flibrary/);
  await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
});

test('theme preference persists and System follows the operating system', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  // A fresh browser defaults to System, which follows the dark OS preference.
  await expect(page.locator('html')).toHaveClass(/dark/);

  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

  await page.goto('/settings');
  await page.getByRole('tab', { name: /preferences/i }).click();

  await page.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    'rgb(248, 250, 252)',
  );
  expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe(
    'rgb(23, 32, 51)',
  );

  await page.reload();
  await page.getByRole('tab', { name: /preferences/i }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);

  // Light tokens must cover the workspace, not only the settings page.
  await page.goto('/library');
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    'rgb(248, 250, 252)',
  );

  await page.goto('/settings');
  await page.getByRole('tab', { name: /preferences/i }).click();
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await page.getByRole('button', { name: 'System' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});

test('authenticated workspace pages and every meeting tab render without client errors', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/login');
  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Action items' })).toBeVisible();

  await page.goto('/ask');
  await expect(page.getByRole('heading', { name: 'Ask MeetEase' })).toBeVisible();

  await page.goto('/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();

  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByRole('tab', { name: /preferences/i }).click();
  await expect(page.getByText(/Appearance/i).first()).toBeVisible();

  await page.goto('/library');
  await page.getByText(/Q4 Product Launch/i).first().click();
  await expect(page).toHaveURL(/\/meetings\//);
  // Results default to the Summary tab; the remaining tabs stay reachable.
  await expect(page.getByRole('tab', { name: /^Summary/i })).toHaveAttribute('aria-selected', 'true');
  for (const tab of ['Summary', 'Tasks', 'Transcript', 'Overview', 'Ask AI', 'Insights', 'Share']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`, 'i') }).click();
    await expect(page.getByRole('tab', { name: new RegExp(`^${tab}`, 'i') })).toHaveAttribute('aria-selected', 'true');
  }

  expect(pageErrors).toEqual([]);
});

test('share tab offers only email and link sharing, and the public link hides the transcript', async ({
  page,
  context,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

  await page.goto('/library');
  await page.getByText(/Q4 Product Launch/i).first().click();
  await page.getByRole('tab', { name: /^Share/i }).click();

  // Only the two intended sharing methods remain.
  await expect(page.getByText('Share via email', { exact: true })).toBeVisible();
  await expect(page.getByText('Create a shareable link', { exact: true })).toBeVisible();
  await expect(page.getByText('People with access')).toHaveCount(0);
  await expect(page.getByText('Pending invitations')).toHaveCount(0);
  await expect(page.getByText('Permission levels')).toHaveCount(0);

  await page.getByRole('button', { name: /^Create shareable link$/i }).click();
  const shareUrl = await page.locator('input[readonly]').first().inputValue();
  expect(shareUrl).toMatch(/\/summary\/sm_/);

  // A recipient with no session can read the summary and action items…
  const anonymous = await context.newPage();
  await anonymous.goto(shareUrl);
  await expect(anonymous.getByText('Shared summary', { exact: true })).toBeVisible();
  await expect(anonymous.getByText('Key Discussion Points', { exact: true })).toBeVisible();
  await expect(anonymous.getByText('Action Items', { exact: true })).toBeVisible();
  await expect(anonymous.getByText(/never exposes the transcript/i)).toBeVisible();
  // …but there is no transcript or audio surface on the public page.
  await expect(anonymous.getByRole('tab', { name: /Transcript/i })).toHaveCount(0);
  await expect(anonymous.getByRole('button', { name: /play|listen|download audio/i })).toHaveCount(0);

  // Revoking immediately disables the link.
  await page.getByRole('button', { name: /Revoke link/i }).click();
  await expect(page.getByRole('button', { name: /^Create shareable link$/i })).toBeVisible();
  await anonymous.reload();
  await expect(anonymous.getByText('This summary link cannot be used')).toBeVisible();
  await anonymous.close();
});
