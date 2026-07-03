import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { PasswordGuard } from './password-guard';
import { PasswordsService } from './passwords.service';
import { SessionGuard } from './session.guard';
import { SessionsService } from './sessions.service';
import { UserDirectoryService } from './user-directory.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [AuthController, UsersController],
  providers: [
    SessionsService,
    PasswordGuard,
    PasswordsService,
    UserDirectoryService,
    UsersService,
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [SessionsService, UserDirectoryService, UsersService],
})
export class IdentityModule {}
