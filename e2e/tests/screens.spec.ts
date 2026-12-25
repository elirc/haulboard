import { expect, test, type APIRequest, type Page } from '@playwright/test';
import { PASSWORD, picture, signIn } from './support';

const FERNWOOD = 'ops@fernwood.example';
const BILLING = 'billing@haulboard.example';
const WAREHOUSE = 'warehouse@haulboard.example';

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

/** Billing staff charge extras for a shipment and issue the invoice. Returns its number. */
async function issueInvoice(
  request: APIRequest,
  baseURL: string,
  reference: string,
): Promise<string> {
  const staff = await request.newContext({
    baseURL,
    extraHTTPHeaders: { origin: new URL(baseURL).origin },
  });
  const post = async (path: string, data?: object): Promise<unknown> => {
    const answer = await staff.post(path, { data });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };
  await post('/api/auth/login', { email: BILLING, password: PASSWORD });
  const found = await staff.get('/api/shipments', { params: { q: reference } });
  const { items } = (await found.json()) as { items: { id: string; customer: { id: string } }[] };
  const { id, customer } = items[0]!;
  for (const charge of [
    { type: 'accessorial', description: 'Liftgate at delivery', amountCents: 4550 },
    { type: 'accessorial', description: 'Two hours of waiting', amountCents: 18_000 },
    { type: 'adjustment', description: 'Credit for a late pickup', amountCents: -2000 },
  ]) {
    await post(`/api/billing/shipments/${id}/charges`, charge);
  }
  const { number } = (await post(`/api/billing/customers/${customer.id}/invoices`)) as {
    number: string;
  };
  await staff.dispose();
  return number;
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

test('a customer pays an invoice in parts', async ({ page, baseURL, playwright }) => {
  await signIn(page, FERNWOOD, '/invoices');
  const reference = await createShipment(page, baseURL!);
  const number = await issueInvoice(playwright.request, baseURL!, reference);
  await page.reload();
  await page.getByRole('link', { name: number }).click();
  await expect(page.getByRole('link', { name: reference }).first()).toBeVisible();
  await picture(page, 'invoice');

  const dialog = page.getByRole('dialog');
  const open = () => page.getByRole('button', { name: 'Pay', exact: true }).click();
  const send = () => dialog.getByRole('button', { name: 'Pay' }).click();
  // The job takes a new payment within two seconds, and the page asks every two seconds.
  const soon = { timeout: 15_000 };

  await open();
  await dialog.getByLabel('Card').selectOption('Test card that the bank refuses');
  await picture(page, 'invoice-pay', { wholePage: false });
  await send();
  await expect(page.getByText('Nothing was taken')).toBeVisible(soon);
  await picture(page, 'invoice-refused');

  await open();
  await dialog.getByLabel('Amount in USD').fill('100');
  await send();
  await expect(page.getByText('$105.50')).toBeVisible(soon);
  await expect(page.getByText('Processing')).toHaveCount(0, soon);
  await picture(page, 'invoice-paid-in-part');

  await open();
  await send();
  await expect(page.getByText('$0.00')).toBeVisible(soon);
  await expect(page.getByText('Processing')).toHaveCount(0, soon);
  await picture(page, 'invoice-paid');

  await page.getByRole('main').getByRole('link', { name: 'Invoices' }).click();
  await expect(page.getByRole('link', { name: number })).toBeVisible();
  await picture(page, 'invoices');
});

test('billing staff look at the invoices of everybody', async ({ page }) => {
  await signIn(page, BILLING, '/invoices');
  const first = page.getByRole('link', { name: /^INV-/ }).first();
  await expect(first).toBeVisible();
  await picture(page, 'invoices-billing');
  await first.click();
  await expect(page.getByRole('heading', { name: 'Payments' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pay', exact: true })).toHaveCount(0);
  await picture(page, 'invoice-billing');
});

/** Reads and writes for whoever is signed in, for what a test needs before it starts. */
function apiOf(page: Page, baseURL: string) {
  const headers = { origin: new URL(baseURL).origin };
  return {
    find: async (path: string) => {
      const { items } = await (await page.request.get(path)).json();
      return items as Record<string, string>[];
    },
    post: async (path: string, data?: object) => {
      const answer = await page.request.post(path, { headers, data });
      expect(answer.ok(), await answer.text()).toBe(true);
      return (await answer.json()) as { id: string; reference: string };
    },
  };
}

/**
 * Announces goods of Fernwood for Chicago, as whoever is signed in. The items are new, so that
 * every run finds the same thing.
 */
async function announceGoods(page: Page, baseURL: string, run: string): Promise<string> {
  const { find, post } = apiOf(page, baseURL);
  const [mug] = await find('/api/skus?q=MUG-BLUE');
  const chicago = (await find('/api/warehouses')).find(({ code }) => code === 'CHI1');
  const { customerId } = mug!;

  const lines: object[] = [];
  for (const [code, name, expectedQuantity] of [
    [`BOWL-${run}`, 'Mixing bowl, 24 cm', 40],
    [`LADLE-${run}`, 'Soup ladle, steel', 120],
    [`TRAY-${run}`, 'Serving tray, beech', null],
  ] as const) {
    const { id: skuId } = await post('/api/skus', { customerId, code, name });
    if (expectedQuantity) lines.push({ skuId, expectedQuantity });
  }
  const customerRef = `PO-${run}`;
  const receipt = { customerId, warehouseId: chicago!.id, customerRef, lines };
  return (await post('/api/receipts', receipt)).reference;
}

/** Six mugs and three pans, reserved in Chicago. Returns the reference of the order. */
async function placeOrder(page: Page, baseURL: string): Promise<string> {
  const { find, post } = apiOf(page, baseURL);
  const [mug] = await find('/api/skus?q=MUG-BLUE');
  const [pan] = await find('/api/skus?q=PAN-28');
  const chicago = (await find('/api/warehouses')).find(({ code }) => code === 'CHI1');
  const { id, reference } = await post('/api/orders', {
    customerId: mug!.customerId,
    warehouseId: chicago!.id,
    customerRef: 'SHOP-2291',
    serviceLevel: 'express',
    shipTo: shop,
    lines: [
      { skuId: mug!.id, quantity: 6 },
      { skuId: pan!.id, quantity: 3 },
    ],
  });
  await post(`/api/orders/${id}/allocate`);
  return reference;
}

test('goods arrive, get counted and go to a shelf', async ({ page, baseURL }) => {
  const run = String(Date.now()).slice(-5);
  const dialog = page.getByRole('dialog');
  await signIn(page, WAREHOUSE, '/receiving');
  await expect(page.getByRole('link', { name: /^RCV-/ }).first()).toBeVisible();
  const reference = await announceGoods(page, baseURL!, run);
  await page.reload();
  await expect(page.getByRole('link', { name: reference })).toBeVisible();
  await picture(page, 'receiving');

  await page.getByRole('link', { name: reference }).click();
  await page.getByRole('button', { name: 'Goods have arrived' }).click();
  await dialog.getByLabel('Dock').selectOption('DOCK-1');
  await picture(page, 'receiving-dock', { wholePage: false });
  await dialog.getByRole('button', { name: 'Save dock' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByLabel(`BOWL-${run}`).fill('38');
  await page.getByLabel(`LADLE-${run}`).fill('120');
  await picture(page, 'receiving-count');
  await page.getByRole('button', { name: 'Add an item' }).click();
  await dialog.getByLabel('Item code').fill(`tray-${run}`);
  await dialog.getByLabel('Counted').fill('6');
  await picture(page, 'receiving-add-item', { wholePage: false });
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await expect(dialog).toHaveCount(0);
  // The other two are not saved yet, and still there.
  await expect(page.getByLabel(`BOWL-${run}`)).toHaveValue('38');

  await page.getByRole('button', { name: 'Complete receipt' }).click();
  await expect(dialog.getByText(`BOWL-${run}: 38 came, 2 missing`)).toBeVisible();
  await picture(page, 'receiving-complete', { wholePage: false });
  await dialog.getByRole('button', { name: 'Complete receipt' }).click();
  await expect(page.getByRole('link', { name: 'Go to putaway' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await picture(page, 'receiving-completed');

  await page.getByRole('link', { name: 'Go to putaway' }).click();
  await expect(page.getByText('Which warehouse do you work in?')).toBeVisible();
  await picture(page, 'putaway-which-warehouse');
  await page.getByRole('combobox', { name: 'Warehouse' }).selectOption('CHI1 Chicago');
  await expect(page.getByRole('button', { name: `Put away BOWL-${run}` })).toBeVisible();
  await picture(page, 'putaway');

  await page.getByRole('button', { name: `Put away BOWL-${run}` }).click();
  await picture(page, 'putaway-dialog', { wholePage: false });
  await dialog.getByLabel('Units').fill('20');
  // A scanner types at the cursor and presses Enter. It does not empty the field first.
  await dialog.getByLabel('Shelf').click();
  await page.keyboard.type('Z-99');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('There is no shelf Z-99 in this warehouse')).toBeVisible();
  await picture(page, 'putaway-no-shelf', { wholePage: false });
  await page.keyboard.type('b-05');
  await page.keyboard.press('Enter');
  await expect(page.getByText(`20 of BOWL-${run} put on B-05`)).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await page.goto('/stock');
  await page.getByLabel('Item code or name').fill(run);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('All 3 shown')).toBeVisible();
  await picture(page, 'stock');
  await page.getByRole('link', { name: `BOWL-${run}` }).click();
  await expect(page.getByRole('rowheader', { name: 'B-05' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Received' })).toBeVisible();
  await picture(page, 'stock-item');

  await page.goto('/movements');
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await file).suggestedFilename()).toBe('movements-CHI1.csv');
  await picture(page, 'movements');
});

test('an order is picked and packed', async ({ page, baseURL }) => {
  const dialog = page.getByRole('dialog');
  const inPackage = (number: number) => page.getByRole('region', { name: `Package ${number}` });
  await signIn(page, WAREHOUSE, '/picking');
  await page.getByRole('combobox', { name: 'Warehouse' }).selectOption('CHI1 Chicago');
  const reference = await placeOrder(page, baseURL!);
  await picture(page, 'picking-start');

  await page.getByRole('button', { name: 'Get the next task' }).click();
  await expect(page.getByText(`Stoneware mug, blue, for order ${reference}`)).toBeVisible();
  await picture(page, 'picking');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('6 of MUG-BLUE picked')).toBeVisible();
  await expect(page.getByText(`Frying pan, 28 cm, for order ${reference}`)).toBeVisible();
  await page.getByLabel('Picked').fill('2');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(dialog.getByText('Only 2 of 3?')).toBeVisible();
  await picture(page, 'picking-short', { wholePage: false });
  await dialog.getByRole('button', { name: 'Yes, that is all' }).click();
  await expect(page.getByText('Nothing left to pick')).toBeVisible();
  await picture(page, 'picking-nothing-left');

  await page.goto('/packing');
  await expect(page.getByRole('link', { name: reference })).toBeVisible();
  await picture(page, 'packing');
  await page.getByRole('link', { name: reference }).click();
  await expect(page.getByText('The goods are at PACK-1.')).toBeVisible();
  await picture(page, 'packing-order');

  await inPackage(1).getByLabel('PAN-28').fill('1');
  await expect(page.getByText('PAN-28: 2 picked, 1 packed')).toBeVisible();
  await page.getByRole('button', { name: 'Add a package' }).click();
  await picture(page, 'packing-does-not-add-up');
  await inPackage(2).getByLabel('PAN-28').fill('1');
  for (const [number, weight, length, width, height] of [
    [1, '4.25', '40', '30', '30'],
    [2, '1.8', '35', '35', '12.5'],
  ] as const) {
    await inPackage(number).getByLabel('Weight in kg').fill(weight);
    await inPackage(number).getByLabel('Length in cm').fill(length);
    await inPackage(number).getByLabel('Width in cm').fill(width);
    await inPackage(number).getByLabel('Height in cm').fill(height);
  }
  await page.getByRole('button', { name: 'Everything is packed' }).click();
  await expect(page.getByText('A dispatcher still has to book this.')).toBeVisible();
  await picture(page, 'packing-packed');
});

test('a customer looks up the stock', async ({ page }) => {
  await signIn(page, FERNWOOD, '/stock?q=MUG-BLUE');
  await page.getByRole('link', { name: 'MUG-BLUE' }).click();
  await expect(page.getByRole('rowheader', { name: 'CHI1' })).toBeVisible();
  await picture(page, 'stock-item-customer');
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
