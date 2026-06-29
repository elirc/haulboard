import type { ApiError } from '@haulboard/contracts';
import { Prisma } from '@haulboard/db';
import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { correlationId } from './correlation';
import { DomainError, RateLimitedError } from './errors';

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.describe(error);
    if (status >= 500) {
      this.logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    }
    if (res.headersSent) return;
    if (error instanceof RateLimitedError) res.setHeader('Retry-After', error.retryAfterSeconds);
    body.error.requestId = correlationId() ?? undefined;
    res.status(status).json(body);
  }

  private describe(error: unknown): { status: number; body: ApiError } {
    if (error instanceof DomainError) {
      const { status, code, message, details } = error;
      return { status, body: { error: { code, message, details } } };
    }
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const code = status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : 'http_error';
      return { status, body: { error: { code, message: error.message } } };
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      // A service should explain the conflict itself. This is the net below it.
      const message = 'This already exists';
      return { status: 409, body: { error: { code: 'conflict', message } } };
    }
    if (isBodyParserError(error)) {
      return {
        status: error.status,
        body: { error: { code: 'invalid_body', message: 'The request body could not be read' } },
      };
    }
    return {
      status: 500,
      body: { error: { code: 'internal', message: 'Something went wrong on our side' } },
    };
  }
}

function isBodyParserError(error: unknown): error is { status: number; type: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  );
}
