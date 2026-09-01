import {
  cancelShipmentV1Schema,
  createShipmentV1Schema,
  errorV1Schema,
  listShipmentsV1Schema,
  shipmentDetailV1Schema,
  shipmentPageV1Schema,
  type ApiScope,
} from '@haulboard/contracts';
import { z } from 'zod';

type Json = Record<string, unknown>;

const ERRORS = {
  401: 'The API key is missing, unknown or revoked',
  403: 'The API key does not have the scope',
  404: 'There is no such shipment in your account',
  409: 'It is not possible now. The code says why',
  422: 'Something is wrong, missing or unknown. The details say what',
  429: 'Too many requests with this API key. Wait for Retry-After',
};
type ErrorStatus = keyof typeof ERRORS;

/**
 * As an input, because then an object stays open for fields that we add later. As an
 * output, zod would close it, and a client made from the document would refuse them.
 */
function jsonSchema(schema: z.ZodType): Json {
  const json = z.toJSONSchema(schema, {
    io: 'input',
    override: ({ jsonSchema: part }) => {
      // The format says the same, and people can read it.
      if (part.format) delete part.pattern;
    },
  });
  delete json.$schema;
  return json as Json;
}

const refTo = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });
const jsonContent = (name: string): Json => ({ 'application/json': { schema: refTo(name) } });

/** One route. Everything that needs a key can answer with 401, 403 and 429. */
function operation(
  operationId: string,
  scope: ApiScope,
  summary: string,
  { ok, errors, ...rest }: { ok: Json; errors: ErrorStatus[] } & Json,
): Json {
  const statuses: ErrorStatus[] = [401, 403, ...errors, 429];
  const failures = statuses.map((status): [string, Json] => [
    String(status),
    { description: ERRORS[status], content: jsonContent('Error') },
  ]);
  return {
    operationId,
    summary,
    security: [{ apiKey: [scope] }],
    ...rest,
    responses: { ...ok, ...Object.fromEntries(failures) },
  };
}

function queryParameters(schema: z.ZodType): Json[] {
  const { properties = {}, required = [] } = jsonSchema(schema) as {
    properties?: Record<string, Json>;
    required?: string[];
  };
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: 'query',
    required: required.includes(name),
    schema: property,
  }));
}

const shipmentId: Json = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const idempotencyKey: Json = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'A new one for every new shipment, such as a UUID, and the same one when you repeat the request. We remember it for 7 days.',
  schema: { type: 'string', minLength: 1, maxLength: 100 },
};
const oneShipment: Json = { description: 'The shipment', content: jsonContent('ShipmentDetail') };

/** The description of the public API for machines. docs/public-api.md is the one for people. */
export const openApiV1: Json = {
  openapi: '3.1.0',
  info: {
    title: 'Haulboard public API',
    version: '1',
    description:
      'We can add fields, values and endpoints without notice, so ignore what you do not know. Times are ISO 8601 in UTC.',
  },
  paths: {
    '/public/v1/shipments': {
      get: operation('listShipments', 'read', 'List your shipments, newest first', {
        parameters: queryParameters(listShipmentsV1Schema),
        ok: { 200: { description: 'One page', content: jsonContent('ShipmentPage') } },
        errors: [422],
      }),
      post: operation('createShipment', 'write', 'Create a shipment', {
        parameters: [idempotencyKey],
        requestBody: { required: true, content: jsonContent('NewShipment') },
        ok: { 201: oneShipment },
        errors: [409, 422],
      }),
    },
    '/public/v1/shipments/{id}': {
      get: operation('getShipment', 'read', 'Read one shipment', {
        parameters: [shipmentId],
        ok: { 200: oneShipment },
        errors: [404],
      }),
    },
    '/public/v1/shipments/{id}/cancel': {
      post: operation('cancelShipment', 'write', 'Cancel a shipment before it is picked up', {
        parameters: [shipmentId],
        requestBody: { required: false, content: jsonContent('Cancellation') },
        ok: { 200: oneShipment },
        errors: [404, 409, 422],
      }),
    },
    '/public/v1/openapi.json': {
      get: {
        operationId: 'getOpenApi',
        summary: 'Read this document',
        security: [],
        responses: {
          200: { description: 'OpenAPI 3.1', content: { 'application/json': { schema: {} } } },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      apiKey: { type: 'http', scheme: 'bearer', description: 'An API key of your account' },
    },
    schemas: {
      ShipmentPage: jsonSchema(shipmentPageV1Schema),
      ShipmentDetail: jsonSchema(shipmentDetailV1Schema),
      NewShipment: jsonSchema(createShipmentV1Schema),
      Cancellation: jsonSchema(cancelShipmentV1Schema),
      Error: jsonSchema(errorV1Schema),
    },
  },
};
