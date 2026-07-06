import { Prisma } from '@haulboard/db';

/** The database knows for sure. Looking first and inserting later leaves a gap. */
export const isUniqueViolation = (error: unknown): boolean => hasCode(error, 'P2002');
export const isForeignKeyViolation = (error: unknown): boolean => hasCode(error, 'P2003');

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}
