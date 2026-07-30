const SIGNATURES = [
  { extension: 'jpg', contentType: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  {
    extension: 'png',
    contentType: 'image/png',
    bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
];

export type ImageType = Omit<(typeof SIGNATURES)[number], 'bytes'>;

/**
 * What the first bytes say. The name and the type that come with an upload are only what
 * the sender claims, and we send these files to other people's browsers later.
 */
export function imageTypeOf(data: Buffer): ImageType | null {
  const found = SIGNATURES.find(({ bytes }) =>
    data.subarray(0, bytes.length).equals(Buffer.from(bytes)),
  );
  return found ? { extension: found.extension, contentType: found.contentType } : null;
}

/** The keys of our files end in the extension of what is inside. */
export function contentTypeOf(key: string): string {
  const found = SIGNATURES.find(({ extension }) => key.endsWith(`.${extension}`));
  return found?.contentType ?? 'application/octet-stream';
}
