import { priceCheckSchema } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { parseDay } from '../days';
import type { PriceRequest } from '../pricing.service';

const pipe = new ZodPipe(priceCheckSchema);

export class PriceCheckDto implements PriceRequest {
  customerId!: string;
  currency!: string;
  serviceLevel!: PriceRequest['serviceLevel'];
  origin!: PriceRequest['origin'];
  destination!: PriceRequest['destination'];
  parcels!: PriceRequest['parcels'];
  shipDate?: Date;

  static fromBody(body: unknown): PriceCheckDto {
    const input = pipe.transform(body);
    const dto = new PriceCheckDto();
    dto.customerId = input.customerId;
    dto.currency = input.currency;
    dto.serviceLevel = input.serviceLevel;
    dto.origin = input.origin;
    dto.destination = input.destination;
    dto.parcels = input.parcels;
    dto.shipDate = input.shipDate ? parseDay(input.shipDate) : undefined;
    return dto;
  }
}
