import { Logger } from '@nestjs/common';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { z } from 'zod';
import {
  CarrierRateLimited,
  CarrierRejected,
  CarrierUnavailable,
  LOGIN_RETRY_MS,
  type CarrierError,
} from '../carrier-errors';
import type { HttpAnswer } from '../http/carrier-http-client';

const logger = new Logger('Tidewater');

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

const escapeXml = (text: string): string =>
  text.replace(/[&<>"]/g, (character) => ENTITIES[character] ?? character);

/** One element. The content is other elements, or text that went through `textElement`. */
export function element(
  name: string,
  attributes: Record<string, string | number>,
  ...content: string[]
): string {
  const list = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escapeXml(String(value))}"`)
    .join('');
  return `<${name}${list}>${content.join('')}</${name}>`;
}

export const textElement = (name: string, text: string): string =>
  element(name, {}, escapeXml(text));

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  ignoreDeclaration: true,
  // Everything stays text. The schemas decide what is a number.
  parseTagValue: false,
  // One of them would otherwise not be a list.
  isArray: (name) => name === 'Rate' || name === 'Shipment' || name === 'Event',
});

const faultSchema = z.object({ code: z.string().min(1), '#text': z.string().default('') });

/** The document says how long to wait. The fault does not. */
const RATE_LIMIT_WAIT_MS = 60_000;

/**
 * Reads the answer to one operation. Tidewater answers 200 whatever happens, so this is
 * where a failure is noticed.
 */
export function readXml<T>(answer: HttpAnswer, root: string, schema: z.ZodType<T>): T {
  const text = answer.body.toString('utf8');
  // Tidewater never sends a DOCTYPE. It could define entities that grow without end.
  if (text.includes('<!DOCTYPE') || XMLValidator.validate(text) !== true) {
    throw new Error('Not the XML that we expect');
  }
  const document = parser.parse(text) as Record<string, unknown>;
  if ('Fault' in document) throw toError(document.Fault);
  if (!(root in document)) throw new Error(`Expected ${root}, got ${Object.keys(document)}`);
  // An element without attributes or content is parsed as an empty text.
  return schema.parse(document[root] === '' ? {} : document[root]);
}

function toError(fault: unknown): CarrierError {
  const { code, '#text': message } = faultSchema.parse(fault);
  if (code.startsWith('SYS-')) {
    return new CarrierUnavailable('tidewater', `tidewater failed: ${message} (${code})`, {
      mayHaveWorked: true,
    });
  }
  if (code.startsWith('THR-')) {
    return new CarrierRateLimited('tidewater', 'tidewater asks us to slow down', {
      retryAfterMs: RATE_LIMIT_WAIT_MS,
    });
  }
  if (code.startsWith('AUT-')) {
    // As for a 401 in the shared client: it is not about this call.
    const problem = `tidewater refuses our login: ${message} (${code})`;
    logger.error(problem);
    return new CarrierUnavailable('tidewater', problem, { retryAfterMs: LOGIN_RETRY_MS });
  }
  return new CarrierRejected('tidewater', { code, message });
}
