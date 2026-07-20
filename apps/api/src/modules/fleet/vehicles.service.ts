import type { CreateVehicleInput, Page, PageQuery } from '@haulboard/contracts';
import type { Vehicle } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { ConflictError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { isUniqueViolation } from '../warehouses/db-errors';

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateVehicleInput): Promise<Vehicle> {
    try {
      return await this.prisma.client.vehicle.create({ data: input });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(
          'There is already a vehicle with this code or license plate',
          'vehicle_exists',
        );
      }
      throw error;
    }
  }

  async list({ cursor, limit }: PageQuery): Promise<Page<Vehicle>> {
    const rows = await this.prisma.client.vehicle.findMany({
      where: afterCursor(cursor),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    return toPage(rows, limit);
  }
}
