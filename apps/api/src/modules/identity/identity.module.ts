import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MessagesModule } from '../messages/messages.module';
import { AuthController } from './auth.controller';
import { IdentityCleanup } from './identity-cleanup';
import { PasswordGuard } from './password-guard';
import { PasswordsService } from './passwords.service';
import { SessionGuard } from './session.guard';
import { SessionsService } from './sessions.service';
import { UserDirectoryService } from './user-directory.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [MessagesModule],
  controllers: [AuthController, UsersController],
  providers: [
    SessionsService,
    PasswordGuard,
    PasswordsService,
    UserDirectoryService,
    UsersService,
    IdentityCleanup,
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [SessionsService, UserDirectoryService],
})
export class IdentityModule {}
