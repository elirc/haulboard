import {
  listDeadLettersQuerySchema,
  type ListDeadLettersQuery,
  type Page,
  type WebhookDeadLetter,
  type WebhookDelivery,
} from '@haulboard/contracts';
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { DeadLettersService } from './dead-letters.service';

const deadLetterParam = new IdPipe('Dead letter');

@Roles('admin')
@Controller('api/admin/webhook-dead-letters')
export class DeadLettersController {
  constructor(private readonly deadLetters: DeadLettersService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listDeadLettersQuerySchema)) query: ListDeadLettersQuery,
  ): Promise<Page<WebhookDeadLetter>> {
    return this.deadLetters.list(auth, query);
  }

  /** The answer is the queued delivery. Its result is in the deliveries of the webhook. */
  @Post(':id/redeliver')
  @HttpCode(202)
  redeliver(
    @Auth() auth: AuthContext,
    @Param('id', deadLetterParam) id: string,
  ): Promise<WebhookDelivery> {
    return this.deadLetters.redeliver(auth, id);
  }
}
