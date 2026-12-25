import {
  errorV1Schema,
  SERVICE_LEVELS_V1,
  SHIPMENT_STATUSES_V1,
  shipmentDetailV1Schema,
  shipmentPageV1Schema,
  type ApiScope,
  type CreatedApiKey,
} from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { createTestApp, type TestApp } from '../support/app';
import { bookedShipment, shipmentBody } from '../support/shipments';

interface Operation {
  operationId: string;
  security: { apiKey?: ApiScope[] }[];
}
interface Document {
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown> };
}
interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
}

describe('the OpenAPI document of v1', () => {
  let t: TestApp;
  let customerId: string;
  let document: Document;

  beforeAll(async () => {
    t = await createTestApp();
    customerId = (await t.createCustomer()).id;
    document = (await t.anonymous().get('/public/v1/openapi.json').expect(200)).body;
  });
  afterAll(() => t.close());

  const newKey = async (scopes: ApiScope[]) => {
    const client = await t.as('customer', customerId);
    const res = await client.post('/api/api-keys', { name: 'Test', scopes }).expect(201);
    return (res.body as CreatedApiKey).key;
  };
  const operations = () =>
    Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => ({ path, method, operation })),
    );
  const call = (method: string, path: string, key?: string) => {
    const agent = t.anonymous();
    const request = method === 'get' ? agent.get(path) : agent.post(path);
    return key ? request.set('Authorization', `Bearer ${key}`) : request;
  };

  it('has every route under /public/v1, and no other', () => {
    const { router } = t.app.getHttpAdapter().getInstance() as unknown as {
      router: { stack: Layer[] };
    };
    const routes = router.stack.flatMap(({ route }) => {
      if (!route?.path.startsWith('/public/v1')) return [];
      const path = route.path.replace(/:(\w+)/g, '{$1}');
      return Object.keys(route.methods).map((method) => `${method} ${path}`);
    });
    expect(routes.length).toBeGreaterThan(0);
    const described = operations().map(({ method, path }) => `${method} ${path}`);
    expect(described.sort()).toEqual(routes.sort());
  });

  it('names the key and the scope that each route really asks for', async () => {
    const keys = { read: await newKey(['read']), write: await newKey(['write']) };
    for (const { method, path, operation } of operations()) {
      const url = path.replace('{id}', randomUUID());
      const scope = operation.security[0]?.apiKey?.[0];
      if (!scope) {
        await call(method, url).expect(200);
        continue;
      }
      await call(method, url).expect(401);
      await call(method, url, keys[scope === 'read' ? 'write' : 'read']).expect(403);
      expect((await call(method, url, keys[scope])).status).not.toBe(403);
    }
  });

  it('is complete in itself', () => {
    expect(document.openapi).toBe('3.1.0');
    const ids = operations().map(({ operation }) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);

    const refs = JSON.stringify(document).match(/#\/components\/schemas\/\w+/g) ?? [];
    const names = new Set(refs.map((ref) => ref.split('/').at(-1)!));
    expect([...names].sort()).toEqual(Object.keys(document.components.schemas).sort());
  });

  it('leaves room in an answer for new fields and values, and none in a request', () => {
    const { ShipmentDetail, NewShipment } = document.components.schemas;
    expect(ShipmentDetail).not.toHaveProperty('additionalProperties');
    expect(NewShipment).toMatchObject({
      additionalProperties: false,
      required: ['origin', 'destination', 'parcels'],
      properties: { serviceLevel: { enum: [...SERVICE_LEVELS_V1] } },
    });
    for (const answer of ['ShipmentPage', 'ShipmentDetail', 'Error']) {
      expect(JSON.stringify(document.components.schemas[answer])).not.toContain('"enum"');
    }
    expect(ShipmentDetail).toMatchObject({
      properties: { status: { type: 'string', examples: [...SHIPMENT_STATUSES_V1] } },
    });
  });

  it('fits the answers, field by field', async () => {
    const key = await newKey(['read', 'write']);
    const url = '/public/v1/shipments';
    // Fields that the schema does not know would get lost here, so the two would differ.
    const fits = (schema: z.ZodType, body: unknown) => expect(schema.parse(body)).toEqual(body);

    const created = await call('post', url, key)
      .set('Idempotency-Key', randomUUID())
      .send(shipmentBody())
      .expect(201);
    fits(shipmentDetailV1Schema, created.body);
    const { id } = await bookedShipment(t, customerId);
    fits(shipmentDetailV1Schema, (await call('get', `${url}/${id}`, key).expect(200)).body);
    fits(shipmentPageV1Schema, (await call('get', `${url}?limit=1`, key).expect(200)).body);
    const cancelled = await call('post', `${url}/${id}/cancel`, key).expect(200);
    fits(shipmentDetailV1Schema, cancelled.body);
    fits(errorV1Schema, (await call('get', `${url}?state=x`, key).expect(422)).body);
    fits(errorV1Schema, (await call('get', `${url}/${randomUUID()}`, key).expect(404)).body);
  });
});
