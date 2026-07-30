import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DiskFileStorage } from './disk-file-storage';

describe('DiskFileStorage', () => {
  let folder: string;
  let storage: DiskFileStorage;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'haulboard-files-'));
    storage = new DiskFileStorage({ STORAGE_DIR: join(folder, 'files') });
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  it('keeps a file until it is removed', async () => {
    const data = Buffer.from('a picture');
    await storage.put('proofs/2026/one.jpg', data);
    expect(await storage.get('proofs/2026/one.jpg')).toEqual(data);
    expect(await readdir(join(folder, 'files/proofs/2026'))).toEqual(['one.jpg']);

    await storage.remove('proofs/2026/one.jpg');
    await storage.remove('proofs/2026/one.jpg');
    expect(await storage.get('proofs/2026/one.jpg')).toBeNull();
  });

  it('never replaces a file', async () => {
    await storage.put('one.jpg', Buffer.from('first'));
    await expect(storage.put('one.jpg', Buffer.from('second'))).rejects.toThrow('EEXIST');
    expect(await storage.get('one.jpg')).toEqual(Buffer.from('first'));
  });

  it('stays in its own folder', async () => {
    await writeFile(join(folder, 'secret.txt'), 'secret');
    await expect(storage.get('../secret.txt')).rejects.toThrow('Bad file key');
    await expect(storage.put('../other.txt', Buffer.from('x'))).rejects.toThrow('Bad file key');
    await expect(storage.remove('../secret.txt')).rejects.toThrow('Bad file key');
  });
});
