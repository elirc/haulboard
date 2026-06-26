import { randomInt } from 'node:crypto';

/** Repeatable random numbers (mulberry32). */
export class SeededRandom {
  private state: number;

  constructor(seed: number, stream: string) {
    this.state = seed | 0;
    for (const char of stream) {
      this.state = Math.imul(this.state ^ char.charCodeAt(0), 0x01000193);
    }
  }

  /** At least 0 and below 1. */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let mixed = this.state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  }

  chance(rate: number): boolean {
    return this.next() < rate;
  }
}

/**
 * One independent stream per purpose. With a single stream, one extra tracking
 * poll would change which webhooks are sent twice.
 */
export class RandomStreams {
  private readonly streams = new Map<string, SeededRandom>();

  constructor(private seed: number) {}

  stream(name: string): SeededRandom {
    let stream = this.streams.get(name);
    if (!stream) {
      stream = new SeededRandom(this.seed, name);
      this.streams.set(name, stream);
    }
    return stream;
  }

  restart(seed: number): void {
    this.seed = seed;
    this.streams.clear();
  }
}

/**
 * For tracking numbers. These ignore the seed: a carrier that restarts must not
 * hand out numbers that are already in our database.
 */
function randomText(length: number, alphabet: string): string {
  return Array.from({ length }, () => alphabet.charAt(randomInt(alphabet.length))).join('');
}

export const randomDigits = (length: number): string => randomText(length, '0123456789');

/** Without letters and digits that people mix up, such as 0 and O. */
export const randomCode = (length: number): string =>
  randomText(length, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789');
