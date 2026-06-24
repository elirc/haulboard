import { z } from 'zod';
import type { CarrierControl } from './carrier';
import { ControlError } from './errors';
import type { FailureSettings } from './failures';
import { json, type CarrierAnswer, type CarrierRequest } from './http';

const advanceSchema = z.strictObject({ trackingNumber: z.string(), to: z.string() });

/** `/__control/*`: the control API over HTTP. */
export function answerControl(control: CarrierControl, request: CarrierRequest): CarrierAnswer {
  try {
    switch (`${request.method} ${request.path}`) {
      case 'GET /__control/state':
        return json(200, control.state());
      case 'PUT /__control/failures': {
        // Only checks that it is an object. setFailures checks the settings.
        const change: Partial<FailureSettings> = parseBody(request, z.record(z.string(), z.any()));
        return json(200, control.setFailures(change));
      }
      case 'POST /__control/advance': {
        const { trackingNumber, to } = parseBody(request, advanceSchema);
        const events = control.advance(trackingNumber, to);
        return json(200, { trackingNumber, status: to, events });
      }
      case 'POST /__control/reset':
        control.reset();
        return json(200, control.state());
      default:
        throw new ControlError(404, `Nothing at ${request.method} ${request.path}`);
    }
  } catch (error) {
    if (error instanceof ControlError) return json(error.status, { error: error.message });
    throw error;
  }
}

function parseBody<T>(request: CarrierRequest, schema: z.ZodType<T>): T {
  let body: unknown;
  try {
    body = JSON.parse(request.body);
  } catch {
    throw new ControlError(422, 'The body is not valid JSON');
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new ControlError(422, z.prettifyError(result.error));
  return result.data;
}
