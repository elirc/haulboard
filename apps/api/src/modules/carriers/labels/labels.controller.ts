import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { Auth, Roles } from '../../../platform/auth/decorators';
import { IdPipe } from '../../../platform/http/id.pipe';
import { LabelsService } from './labels.service';

@Controller('api/shipments/:shipmentId/legs/:legId/label')
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}

  /** The document to print. 404 until the carrier has made it. */
  @Roles('customer', 'dispatcher', 'warehouse')
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async download(
    @Auth() auth: AuthContext,
    @Param('shipmentId', new IdPipe('Shipment')) shipmentId: string,
    @Param('legId', new IdPipe('Label')) legId: string,
  ): Promise<StreamableFile> {
    const { fileName, contentType, content } = await this.labels.document(auth, shipmentId, legId);
    const disposition = `inline; filename="${fileName}"`;
    return new StreamableFile(content, { type: contentType, disposition });
  }
}
