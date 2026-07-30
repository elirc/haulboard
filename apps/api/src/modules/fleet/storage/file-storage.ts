/** Where we keep files. The database only has their keys. */
export abstract class FileStorage {
  /** Refuses a key that is already in use. */
  abstract put(key: string, data: Buffer): Promise<void>;
  /** Null when there is no such file. */
  abstract get(key: string): Promise<Buffer | null>;
  /** Fine when there is no such file. */
  abstract remove(key: string): Promise<void>;
}
