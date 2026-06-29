import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { correlationId } from './correlation';
import { bigintAsString } from './json';

/** One JSON object per line, with the correlation id of the request or job. */
export class JsonLogger extends ConsoleLogger {
  protected override printMessages(
    messages: unknown[],
    context = '',
    logLevel: LogLevel = 'log',
  ): void {
    for (const message of messages) {
      const line = JSON.stringify(
        {
          time: new Date().toISOString(),
          level: logLevel,
          context,
          correlationId: correlationId() ?? undefined,
          ...(typeof message === 'object' && message !== null ? message : { message }),
        },
        bigintAsString,
      );
      process.stdout.write(`${line}\n`);
    }
  }

  protected override printStackTrace(stack: string): void {
    if (stack) process.stdout.write(`${JSON.stringify({ level: 'error', stack })}\n`);
  }
}
