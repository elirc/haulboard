import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CarrierCallLog } from '../carrier-call-log';
import {
  CarrierRateLimited,
  CarrierRejected,
  CarrierUnavailable,
  LOGIN_RETRY_MS,
  type CarrierError,
} from '../carrier-errors';
import {
  CarrierHttpClient,
  readJson,
  type ClientSettings,
  type HttpAnswer,
} from '../http/carrier-http-client';
import { KestrelAuth, type KestrelLogin } from './kestrel-auth';

const UPSTREAM = -32000;
const TOO_MANY_REQUESTS = -32029;

/** The `code` of a `CarrierRejected`. */
const TOKEN_REFUSED = '-32001';
export const UNKNOWN_PARCEL = '-32004';

const errorSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z
    .object({
      retryAfterMs: z.number().nonnegative().optional(),
      fields: z.array(z.object({ field: z.string(), message: z.string() })).default([]),
    })
    .default({ fields: [] }),
});
type RpcError = z.infer<typeof errorSchema>;

export interface RpcCall<T> {
  /** The name in the call log. */
  operation: string;
  method: string;
  params: object;
  result: z.ZodType<T>;
  canRepeat: boolean;
  interactive?: boolean;
}

/** JSON-RPC calls to Kestrel, each with a token. */
export class KestrelRpc {
  private readonly http: CarrierHttpClient;
  private readonly auth: KestrelAuth;

  constructor(
    login: KestrelLogin,
    log: Pick<CarrierCallLog, 'record'>,
    settings?: Partial<ClientSettings>,
  ) {
    this.http = new CarrierHttpClient(
      { carrierId: 'kestrel', baseUrl: login.baseUrl },
      log,
      settings,
    );
    this.auth = new KestrelAuth(login, log, settings?.now);
  }

  /**
   * Repeats a call once when its token is refused. Kestrel checks the token before anything
   * else, so this is safe for calls that must not be repeated as well.
   */
  async call<T>(call: RpcCall<T>): Promise<T> {
    for (let isRepeated = false; ; isRepeated = true) {
      const token = await this.auth.getToken();
      try {
        return await this.send(call, token);
      } catch (error) {
        if (!(error instanceof CarrierRejected) || error.code !== TOKEN_REFUSED) throw error;
        this.auth.forget(token);
        if (!isRepeated) continue;
        const message = 'kestrel refuses the token that it just gave us';
        throw new CarrierUnavailable('kestrel', message, {
          mayHaveWorked: error.mayHaveWorked,
          retryAfterMs: LOGIN_RETRY_MS,
          cause: error,
        });
      }
    }
  }

  private send<T>(call: RpcCall<T>, token: string): Promise<T> {
    const { operation, method, params, result, canRepeat, interactive } = call;
    return this.http.call<T>({
      operation,
      method: 'POST',
      url: '/rpc',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }),
      canRepeat,
      interactive,
      read: (answer) => readResult(answer, result),
    });
  }
}

/** Kestrel answers 200 whatever happens, so this is where a failure is noticed. */
function readResult<T>(answer: HttpAnswer, schema: z.ZodType<T>): T {
  const { error, result } = readJson(
    answer,
    z.object({ error: errorSchema.optional(), result: z.unknown().optional() }),
  );
  if (error) throw toCarrierError(error);
  return schema.parse(result);
}

function toCarrierError({ code, message, data }: RpcError): CarrierError {
  if (code === UPSTREAM) {
    const options = { mayHaveWorked: true };
    return new CarrierUnavailable('kestrel', `kestrel failed: ${message} (${code})`, options);
  }
  if (code === TOO_MANY_REQUESTS) {
    const { retryAfterMs } = data;
    return new CarrierRateLimited('kestrel', 'kestrel asks us to slow down', { retryAfterMs });
  }
  const fields = data.fields.map((wrong) => `${wrong.field}: ${wrong.message}`);
  return new CarrierRejected('kestrel', {
    code: String(code),
    message: [message, ...fields].join(', '),
  });
}
