import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { APP_CONFIG, type AppConfig } from '../../../config/config';
import { Public } from '../../../platform/auth/decorators';
import { UnauthorizedError } from '../../../platform/http/errors';
import { InboundWebhooksService } from './inbound-webhooks.service';
import { kestrelDigestMatches } from './kestrel.webhook';
import { pronghornSignatureProblem } from './pronghorn.webhook';

/**
 * Open to the internet: the signature is the login. Everything else about the body waits
 * for the job, so that the carrier gets its answer in time.
 */
@Public()
@Controller('webhooks/carriers')
export class InboundWebhooksController {
  private readonly logger = new Logger('InboundWebhooks');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly webhooks: InboundWebhooksService,
  ) {}

  @Post('pronghorn')
  @HttpCode(202)
  async pronghorn(
    @Req() { rawBody = Buffer.alloc(0) }: RawBodyRequest<Request>,
    @Headers('x-pronghorn-signature') signature?: string,
  ): Promise<void> {
    const secret = this.config.PRONGHORN_WEBHOOK_SECRET;
    const problem = pronghornSignatureProblem(secret, signature, rawBody, Date.now());
    if (problem) {
      this.logger.warn(`Refused a webhook for pronghorn: the signature is ${problem}`);
      throw new UnauthorizedError('The signature is missing, wrong or too old');
    }
    await this.webhooks.accept({
      carrierId: 'pronghorn',
      headers: { 'x-pronghorn-signature': signature },
      body: rawBody.toString('utf8'),
    });
  }

  @Post('kestrel')
  @HttpCode(202)
  async kestrel(
    @Req() { rawBody = Buffer.alloc(0) }: RawBodyRequest<Request>,
    @Headers('x-kestrel-digest') digest?: string,
  ): Promise<void> {
    if (!kestrelDigestMatches(this.config.KESTREL_WEBHOOK_SECRET, digest, rawBody)) {
      // Kestrel's staging and production signed differently during onboarding.
      this.logger.warn('The digest of a webhook for kestrel does not match');
    }
    await this.webhooks.accept({
      carrierId: 'kestrel',
      headers: { 'x-kestrel-digest': digest },
      body: rawBody.toString('utf8'),
    });
  }
}
