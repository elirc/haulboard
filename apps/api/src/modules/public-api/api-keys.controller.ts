import {
  createApiKeySchema,
  listApiKeysQuerySchema,
  type ApiKeyView,
  type CreateApiKeyInput,
  type CreatedApiKey,
  type ListApiKeysQuery,
  type Page,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ApiKeysService } from './api-keys.service';

/** For the web app. Admins can see and revoke keys, so that they can stop one that leaked. */
@Roles('customer')
@Controller('api/api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listApiKeysQuerySchema)) query: ListApiKeysQuery,
  ): Promise<Page<ApiKeyView>> {
    return this.keys.list(auth, query);
  }

  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createApiKeySchema)) input: CreateApiKeyInput,
  ): Promise<CreatedApiKey> {
    return this.keys.create(auth, input);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  revoke(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('API key')) id: string,
  ): Promise<ApiKeyView> {
    return this.keys.revoke(auth, id);
  }
}
