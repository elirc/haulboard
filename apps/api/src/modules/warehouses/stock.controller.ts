import { adjustStockSchema, type AdjustedStock, type AdjustStockInput } from '@haulboard/contracts';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { StockService } from './stock.service';

@Controller('api/stock')
export class StockController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  @Roles('warehouse')
  @Post('adjustments')
  @HttpCode(200)
  adjust(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(adjustStockSchema)) input: AdjustStockInput,
  ): Promise<AdjustedStock> {
    return this.prisma.transaction((tx) => this.stock.adjust(tx, auth, input));
  }
}
