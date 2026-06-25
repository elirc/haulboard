import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { InvalidInputError } from './errors';

/** `@Body(new ZodPipe(schema))` checks the input and passes on the parsed value. */
export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw new InvalidInputError(
      'Some fields are not valid',
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    );
  }
}
