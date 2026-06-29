import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { NotFoundError } from './errors';

const uuid = z.uuid();

/** `@Param('id', new IdPipe('Shipment'))`: a malformed id is an id that does not exist. */
export class IdPipe implements PipeTransform<unknown, string> {
  constructor(private readonly what: string) {}

  transform(value: unknown): string {
    const result = uuid.safeParse(value);
    if (!result.success) throw new NotFoundError(this.what);
    return result.data;
  }
}
