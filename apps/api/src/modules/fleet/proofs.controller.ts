import { PROOF_FILES, type ProofFile, type ProofOfDeliveryView } from '@haulboard/contracts';
import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { NotFoundError } from '../../platform/http/errors';
import { IdPipe } from '../../platform/http/id.pipe';
import { toProof } from './driver-views';
import { ProofsService } from './proofs.service';

const shipmentParam = new IdPipe('Shipment');

/** The same roles as for the shipment itself. */
@Roles('customer', 'dispatcher', 'warehouse', 'billing')
@Controller('api/shipments/:shipmentId/proofs')
export class ProofsController {
  constructor(private readonly proofs: ProofsService) {}

  @Get()
  async list(
    @Auth() auth: AuthContext,
    @Param('shipmentId', shipmentParam) shipmentId: string,
  ): Promise<ProofOfDeliveryView[]> {
    const rows = await this.proofs.list(auth, shipmentId);
    return rows.map((row) => toProof(shipmentId, row));
  }

  /** Names and signatures of people, so no cache may keep them. */
  @Get(':proofId/:file')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async read(
    @Auth() auth: AuthContext,
    @Param('shipmentId', shipmentParam) shipmentId: string,
    @Param('proofId', new IdPipe('Picture')) proofId: string,
    @Param('file') file: string,
  ): Promise<StreamableFile> {
    if (!PROOF_FILES.includes(file as ProofFile)) throw new NotFoundError('Picture');
    const { data, contentType } = await this.proofs.read(
      auth,
      shipmentId,
      proofId,
      file as ProofFile,
    );
    return new StreamableFile(data, { type: contentType, disposition: 'inline' });
  }
}
