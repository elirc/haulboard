import type { TrackedShipment } from '@haulboard/contracts';
import { Controller, Get, Header, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../../platform/auth/decorators';
import { RateLimitedError } from '../../../platform/http/errors';
import { networkOf } from '../../../platform/rate-limit/network';
import { RateLimiter } from '../../../platform/rate-limit/rate-limiter';
import { TrackingLinksService } from './tracking-links.service';

/** Per network. Nobody guesses a token, so this is about scripts that ask all day. */
const LIMIT = { limit: 60, windowMs: 60_000 };

@Public()
@Controller('public/track')
export class PublicTrackingController {
  constructor(
    private readonly links: TrackingLinksService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':token')
  // A copy in between would outlive a link that somebody turns off.
  @Header('Cache-Control', 'no-store')
  async track(@Req() { ip }: Request, @Param('token') token: string): Promise<TrackedShipment> {
    const network = ip ? networkOf(ip) : 'unknown';
    const { allowed, resetMs } = await this.limiter.hit(`track:${network}`, LIMIT);
    if (!allowed) throw new RateLimitedError(Math.ceil(resetMs / 1000));
    return this.links.open(token);
  }
}
