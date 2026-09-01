import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../../../platform/auth/decorators';
import { openApiV1 } from './openapi-v1';

@Controller('public/v1/openapi.json')
export class OpenApiV1Controller {
  /** Without a key, so that people can look at it before they have an account. */
  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=3600')
  read(): object {
    return openApiV1;
  }
}
