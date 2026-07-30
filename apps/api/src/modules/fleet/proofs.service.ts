import type { ProofFile } from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../platform/auth/auth-context';
import { InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { FileStorage } from './storage/file-storage';
import { contentTypeOf, imageTypeOf } from './storage/image-type';

const withStop = { stop: { select: { finishedAt: true } } } satisfies Prisma.ProofOfDeliveryInclude;
export type ProofRow = Prisma.ProofOfDeliveryGetPayload<{ include: typeof withStop }>;

export type ProofUploads = Partial<Record<ProofFile, Buffer>>;
export interface StoredFiles {
  photoKey: string | null;
  signatureKey: string | null;
}

@Injectable()
export class ProofsService {
  private readonly logger = new Logger(ProofsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
    private readonly storage: FileStorage,
  ) {}

  /** Whoever may see the shipment may see its proofs. For anybody else it does not exist. */
  async list(auth: AuthContext, shipmentId: string): Promise<ProofRow[]> {
    const { legs } = await this.shipments.get(auth, shipmentId);
    return this.prisma.client.proofOfDelivery.findMany({
      where: { stop: { legId: { in: legs.map(({ id }) => id) } } },
      include: withStop,
      orderBy: { stop: { finishedAt: 'asc' } },
    });
  }

  async read(
    auth: AuthContext,
    shipmentId: string,
    proofId: string,
    file: ProofFile,
  ): Promise<{ data: Buffer; contentType: string }> {
    const proof = (await this.list(auth, shipmentId)).find(({ id }) => id === proofId);
    const key = file === 'photo' ? proof?.photoKey : proof?.signatureKey;
    if (!key) throw new NotFoundError('Picture');
    const data = await this.storage.get(key);
    if (!data) {
      this.logger.error(`The file ${key} of proof ${proofId} is missing`);
      throw new NotFoundError('Picture');
    }
    return { data, contentType: contentTypeOf(key) };
  }

  /** Call it before the transaction that saves the keys: a disk or a bucket can be slow. */
  async store({ photo, signature }: ProofUploads): Promise<StoredFiles> {
    // Both keys first, so that nothing is stored when one of the files is no picture.
    const photoKey = photo ? newKey('photo', photo) : null;
    const signatureKey = signature ? newKey('signature', signature) : null;
    if (photo && photoKey) await this.storage.put(photoKey, photo);
    if (signature && signatureKey) await this.storage.put(signatureKey, signature);
    return { photoKey, signatureKey };
  }

  /** Files that no proof uses. A file that stays behind does no harm, so this never fails. */
  async discard({ photoKey, signatureKey }: StoredFiles): Promise<void> {
    for (const key of [photoKey, signatureKey]) {
      if (!key) continue;
      await this.storage.remove(key).catch((error: unknown) => {
        this.logger.warn(`Could not remove ${key}: ${String(error)}`);
      });
    }
  }
}

function newKey(name: ProofFile, data: Buffer): string {
  const type = imageTypeOf(data);
  if (!type) {
    throw new InvalidInputError('Only pictures can be a proof of delivery', [
      { path: name, message: 'Must be a JPEG or a PNG' },
    ]);
  }
  const month = new Date().toISOString().slice(0, 7);
  return `proofs/${month}/${randomUUID()}.${type.extension}`;
}
