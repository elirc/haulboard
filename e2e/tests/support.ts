import { expect, test, type Page } from '@playwright/test';

/** Every account of the development seed has this password. */
export const PASSWORD = 'haulboard-dev';

export async function signIn(page: Page, email: string, path = '/') {
  await page.goto(path);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Password')).toHaveCount(0);
}

/**
 * Keeps a picture in `test-results/screens`, and checks that nobody has to scroll
 * sideways. An open dialog belongs to the window, so take that one without `wholePage`.
 */
export async function picture(page: Page, name: string, { wholePage = true } = {}) {
  await expect(page.getByText('Loading')).toHaveCount(0);
  const { project } = test.info();
  await page.screenshot({
    path: `test-results/screens/${project.name}/${name}.png`,
    fullPage: wholePage,
    animations: 'disabled',
  });
  const tooWide = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
  expect(tooWide, `${name} is wider than the window`).toBe(0);
}
