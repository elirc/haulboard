import { type CarrierAnswer, Refusal } from '@haulboard/carrier-kit';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

export const escapeXml = (text: string): string =>
  text.replace(/[&<>"]/g, (character) => ENTITIES[character] ?? character);

/** One element. The content is XML already: escape text before passing it in. */
export function element(
  name: string,
  attributes: Record<string, string | number> = {},
  ...content: string[]
): string {
  const list = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escapeXml(String(value))}"`)
    .join('');
  return content.length === 0
    ? `<${name}${list}/>`
    : `<${name}${list}>${content.join('')}</${name}>`;
}

/** Tidewater answers 200 whatever happens. */
export function xmlAnswer(body: string): CarrierAnswer {
  return {
    status: 200,
    headers: { 'Content-Type': 'application/xml' },
    body: `<?xml version="1.0" encoding="UTF-8"?>\n${body}`,
  };
}

export const fault = (code: string, message: string): CarrierAnswer =>
  xmlAnswer(element('Fault', { code }, escapeXml(message)));

export const refuse = (code: string, message: string): Refusal => new Refusal(fault(code, message));

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  ignoreDeclaration: true,
  // Everything stays text. A postal code such as 07102 must keep its zero.
  parseTagValue: false,
  isArray: (name) => name === 'Unit' || name === 'ProNumber',
});

/** The name of the root element and what is inside it. */
export function parseXml(body: string): { operation: string; content: unknown } {
  if (XMLValidator.validate(body) !== true) throw refuse('VAL-001', 'Not valid XML');
  const [root] = Object.entries(parser.parse(body) as Record<string, unknown>);
  if (!root) throw refuse('VAL-001', 'Not valid XML');
  return { operation: root[0], content: root[1] };
}
