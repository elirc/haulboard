import {
  messageQuerySchema,
  type MessageQuery,
  type OutboundMessageItem,
  type Page,
} from '@haulboard/contracts';
import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { MessagesService } from './messages.service';

/** For support: did we send it, to whom, and if not, why? */
@Roles('admin')
@Controller('api/admin/messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(messageQuerySchema)) query: MessageQuery,
  ): Promise<Page<OutboundMessageItem>> {
    return this.messages.list(auth, query);
  }
}
