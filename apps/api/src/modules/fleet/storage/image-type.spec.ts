import { contentTypeOf, imageTypeOf } from './image-type';

describe('imageTypeOf', () => {
  it('knows a JPEG and a PNG by their first bytes', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(imageTypeOf(jpeg)).toEqual({ extension: 'jpg', contentType: 'image/jpeg' });
    expect(imageTypeOf(png)).toEqual({ extension: 'png', contentType: 'image/png' });
  });

  it.each(['', '<svg xmlns="http://www.w3.org/2000/svg"/>', '<html>', 'GIF89a', '\u0089PN'])(
    'refuses %j',
    (text) => {
      expect(imageTypeOf(Buffer.from(text, 'latin1'))).toBeNull();
    },
  );
});

describe('contentTypeOf', () => {
  it('reads it from the key', () => {
    expect(contentTypeOf('proofs/2026-07/one.jpg')).toBe('image/jpeg');
    expect(contentTypeOf('proofs/2026-07/one.png')).toBe('image/png');
    expect(contentTypeOf('proofs/2026-07/one')).toBe('application/octet-stream');
  });
});
