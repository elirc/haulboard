import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { SessionGuard } from './session.guard';
import { SessionsService } from './sessions.service';
import { UserDirectoryService } from './user-directory.service';

@Module({
  controllers: [AuthController],
  providers: [
    SessionsService,
    UserDirectoryService,
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [SessionsService, UserDirectoryService],
})
export class IdentityModule {}
