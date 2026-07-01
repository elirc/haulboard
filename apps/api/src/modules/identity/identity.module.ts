import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { PasswordGuard } from './password-guard';
import { PasswordsService } from './passwords.service';
import { SessionGuard } from './session.guard';
import { SessionsService } from './sessions.service';
import { UserDirectoryService } from './user-directory.service';

@Module({
  controllers: [AuthController],
  providers: [
    SessionsService,
    PasswordGuard,
    PasswordsService,
    UserDirectoryService,
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [SessionsService, UserDirectoryService],
})
export class IdentityModule {}
