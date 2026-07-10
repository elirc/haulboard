import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, picture, signIn } from './support';

const FERNWOOD = 'ops@fernwood.example';

const warehouse = {
  name: 'Fernwood Kitchenware',
  line1: '2100 Mill Street',
  line2: 'Dock 4',
  city: 'Portland',
  region: 'OR',
  postalCode: '97201',
  country: 'US',
  phone: '503-555-0142',
};
const shop = {
  name: 'Fernwood Shop Sacramento',
  line1: '18 Harbor Avenue',
  city: 'Sacramento',
  region: 'CA',
  postalCode: '95814',
  country: 'US',
};

/** Creates a shipment for whoever is signed in, and returns its reference. */
async function createShipment(page: Page, baseURL: string): Promise<string> {
  const answer = await page.request.post('/api/shipments', {
    headers: { origin: new URL(baseURL).origin },
    data: {
      serviceLevel: 'express',
      customerRef: 'PO-1187',
      origin: warehouse,
      destination: shop,
      parcels: [
        {
          weightGrams: 12_400,
          lengthMm: 600,
          widthMm: 400,
          heightMm: 300,
          description: 'Cast iron pans',
        },
        { weightGrams: 3_250, lengthMm: 400, widthMm: 300, heightMm: 205 },
      ],
    },
  });
  expect(answer.status(), await answer.text()).toBe(201);
  const { reference } = (await answer.json()) as { reference: string };
  return reference;
}

test('a customer finds a shipment and cancels it', async ({ page, baseURL }) => {
  await page.goto('/shipments');
  await expect(page.getByLabel('Email')).toBeVisible();
  await picture(page, 'sign-in');

  await signIn(page, FERNWOOD, '/shipments');
  const reference = await createShipment(page, baseURL!);
  await createShipment(page, baseURL!);
  await page.reload();
  await expect(page.getByRole('link', { name: reference })).toBeVisible();
  await picture(page, 'shipments');

  await page.getByLabel('Reference').fill(reference);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('All 1 shown')).toBeVisible();
  await page.getByRole('link', { name: reference }).click();
  await expect(page.getByRole('heading', { name: reference, level: 1 })).toBeVisible();
  await picture(page, 'shipment');

  const cancel = page.getByRole('main').getByRole('button', { name: 'Cancel shipment' }).first();
  const dialog = page.getByRole('dialog');
  await cancel.click();
  await expect(dialog).toBeVisible();
  await picture(page, 'shipment-cancel', { wholePage: false });
  // Escape keeps the shipment, and the keyboard goes on where it was.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(cancel).toBeFocused();

  await cancel.click();
  await dialog.getByLabel('Reason').fill('Ordered twice');
  await dialog.getByRole('button', { name: 'Cancel shipment' }).click();
  await expect(page.getByText(`${reference} is cancelled`)).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await picture(page, 'shipment-cancelled');

  // Back at the list, the search is still there.
  await page.getByRole('main').getByRole('link', { name: 'Shipments' }).click();
  await expect(page.getByLabel('Reference')).toHaveValue(reference);

  await page.getByLabel('Status').selectOption('Delivered');
  await expect(page.getByText('No shipments match these filters')).toBeVisible();
  await picture(page, 'shipments-no-match');
});

test('a customer saves an address', async ({ page }) => {
  await signIn(page, FERNWOOD, '/account');
  await page.getByRole('button', { name: 'Add address' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await picture(page, 'address-dialog', { wholePage: false });

  // Different for each run, so that the test can find its own.
  const label = `Shop ${Date.now()}`;
  await dialog.getByLabel('Label').fill(label);
  await dialog.getByLabel('Person or company').fill(shop.name);
  await dialog.getByLabel('Street and number').fill(shop.line1);
  await dialog.getByLabel('City').fill(shop.city);
  await dialog.getByLabel('State or region').fill(shop.region);
  await dialog.getByLabel('Postal code').fill(shop.postalCode);
  await dialog.getByRole('button', { name: 'Save address' }).click();
  await expect(page.getByRole('heading', { name: label })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await picture(page, 'account');

  await page.getByRole('button', { name: `Archive ${label}` }).click();
  await dialog.getByRole('button', { name: 'Archive address' }).click();
  await expect(page.getByRole('heading', { name: label })).toHaveCount(0);
});

test('a dispatcher looks up a customer and its shipments', async ({ page, isMobile }) => {
  await signIn(page, 'dispatch@haulboard.example');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await picture(page, 'home-dispatcher');

  if (isMobile) {
    await page.getByRole('button', { name: 'Menu' }).click();
    await picture(page, 'menu-dispatcher');
  }
  await page.getByRole('navigation').getByRole('link', { name: 'Customers' }).click();
  await expect(page.getByRole('link', { name: 'Quillon Books' })).toBeVisible();
  await picture(page, 'customers');

  await page.getByRole('link', { name: 'Fernwood Kitchenware' }).click();
  await expect(page.getByRole('heading', { name: 'Saved addresses' })).toBeVisible();
  await picture(page, 'customer');

  await page.getByRole('link', { name: 'Show shipments' }).click();
  await expect(page.getByText('Only Fernwood Kitchenware')).toBeVisible();
  await picture(page, 'shipments-of-customer');
});

test('a driver gets the simple view', async ({ page }) => {
  await signIn(page, 'driver@haulboard.example');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await picture(page, 'home-driver');
});

test('somebody with an invitation chooses a password', async ({ page, baseURL }) => {
  await page.goto('/set-password');
  await expect(page.getByText('This link is not complete')).toBeVisible();
  await picture(page, 'set-password-no-token');

  // The admin tries the link in the browser where they are signed in themselves.
  const headers = { origin: new URL(baseURL!).origin };
  await page.request.post('/api/auth/login', {
    headers,
    data: { email: 'admin@haulboard.example', password: PASSWORD },
  });
  const email = `dispatch-${Date.now()}@haulboard.example`;
  const invited = await page.request.post('/api/users', {
    headers,
    data: { email, name: 'Nico New', role: 'dispatcher' },
  });
  expect(invited.status(), await invited.text()).toBe(201);
  const { setPasswordUrl } = (await invited.json()) as { setPasswordUrl: string };

  await page.goto(setPasswordUrl);
  const password = page.getByLabel('New password');
  const repeated = page.getByLabel('Repeat the password');
  const send = page.getByRole('button', { name: 'Set password' });
  await password.fill('a long password');
  await repeated.fill('another password');
  await send.click();
  await expect(page.getByText('The two passwords are not the same')).toBeVisible();
  await picture(page, 'set-password');

  await repeated.fill('a long password');
  await send.click();
  await expect(page.getByRole('heading', { name: 'Your password is set' })).toBeVisible();
  await picture(page, 'set-password-done');

  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('a long password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Signed in as Nico New')).toBeVisible();

  // The link works once.
  await page.goto(setPasswordUrl);
  await password.fill('a third password');
  await repeated.fill('a third password');
  await send.click();
  await expect(page.getByRole('alert')).toContainText('was used before');
  await picture(page, 'set-password-dead-link');
});
