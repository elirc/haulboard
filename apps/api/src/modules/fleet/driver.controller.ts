import {
  arriveAtStopSchema,
  completeStopSchema,
  failStopSchema,
  MAX_PROOF_FILE_BYTES,
  type ArriveAtStopInput,
  type CompleteStopInput,
  type DriverDay,
  type DriverRoute,
  type FailStopInput,
  type ProofFile,
} from '@haulboard/contracts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { DriverRoutesService } from './driver-routes.service';
import { toDriverRoute } from './driver-views';

const stopParam = new IdPipe('Stop');

/** Kept in memory: two small files at most, and they are checked before they are stored. */
const proofFiles = FileFieldsInterceptor(
  [
    { name: 'photo', maxCount: 1 },
    { name: 'signature', maxCount: 1 },
  ],
  { limits: { fileSize: MAX_PROOF_FILE_BYTES, fields: 10, fieldSize: 10_000 } },
);
type Uploaded = Partial<Record<ProofFile, { buffer: Buffer }[]>>;

/** For the phone of a driver. */
@Roles('driver')
@Controller('api/driver')
export class DriverController {
  constructor(private readonly routes: DriverRoutesService) {}

  @Get('routes')
  async today(@Auth() auth: AuthContext): Promise<DriverDay> {
    return { routes: (await this.routes.today(auth)).map(toDriverRoute) };
  }

  @Post('stops/:id/arrive')
  @HttpCode(200)
  async arrive(
    @Auth() auth: AuthContext,
    @Param('id', stopParam) id: string,
    @Body(new ZodPipe(arriveAtStopSchema)) input: ArriveAtStopInput,
  ): Promise<DriverRoute> {
    return toDriverRoute(await this.routes.arrive(auth, id, input));
  }

  @Post('stops/:id/complete')
  @HttpCode(200)
  @UseInterceptors(proofFiles)
  async complete(
    @Auth() auth: AuthContext,
    @Param('id', stopParam) id: string,
    @Body(new ZodPipe(completeStopSchema)) input: CompleteStopInput,
    @UploadedFiles() files: Uploaded = {},
  ): Promise<DriverRoute> {
    const uploads = { photo: files.photo?.[0]?.buffer, signature: files.signature?.[0]?.buffer };
    return toDriverRoute(await this.routes.complete(auth, id, input, uploads));
  }

  @Post('stops/:id/fail')
  @HttpCode(200)
  async fail(
    @Auth() auth: AuthContext,
    @Param('id', stopParam) id: string,
    @Body(new ZodPipe(failStopSchema)) input: FailStopInput,
  ): Promise<DriverRoute> {
    return toDriverRoute(await this.routes.fail(auth, id, input));
  }
}
