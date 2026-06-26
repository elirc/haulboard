import { json, type CarrierAnswer } from '@haulboard/carrier-kit';
import { z } from 'zod';

export const CODES = {
  invalidJson: -32700,
  invalidRequest: -32600,
  unknownMethod: -32601,
  invalidParams: -32602,
  upstream: -32000,
  invalidToken: -32001,
  unknownParcel: -32004,
  wrongState: -32009,
  tooManyRequests: -32029,
} as const;

/** Thrown by a method. Becomes the `error` of the answer. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

const requestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
});

/** The id has to be in every answer, failures included. Null when it cannot be read. */
function readId(body: string): string | number | null {
  try {
    return requestSchema.shape.id.parse((JSON.parse(body) as { id?: unknown }).id);
  } catch {
    return null;
  }
}

export function rpcFailure(body: string, error: RpcError): CarrierAnswer {
  const { code, message, data } = error;
  return json(200, { jsonrpc: '2.0', id: readId(body), error: { code, message, data } });
}

/** Runs one call. Errors have status 200 too, as in most JSON-RPC services. */
export function answerRpc(
  body: string,
  run: (method: string, params: unknown) => unknown,
): CarrierAnswer {
  try {
    const { id, method, params } = readCall(body);
    return json(200, { jsonrpc: '2.0', id, result: run(method, params) });
  } catch (error) {
    if (error instanceof RpcError) return rpcFailure(body, error);
    throw error;
  }
}

function readCall(body: string): z.infer<typeof requestSchema> {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw new RpcError(CODES.invalidJson, 'not valid JSON');
  }
  const result = requestSchema.safeParse(value);
  if (!result.success) throw new RpcError(CODES.invalidRequest, 'not a JSON-RPC 2.0 call');
  return result.data;
}

/** Checks the params of a method, or throws -32602 with the wrong fields. */
export function checkParams<T>(schema: z.ZodType<T>, params: unknown): T {
  const result = schema.safeParse(params);
  if (result.success) return result.data;
  const fields = result.error.issues.map(({ path, message }) => ({
    field: path.join('.'),
    message,
  }));
  throw new RpcError(CODES.invalidParams, 'invalid params', { fields });
}
