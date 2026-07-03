import {
  changeRoleSchema,
  inviteUserSchema,
  userQuerySchema,
  type ChangeRoleInput,
  type InviteUserInput,
  type Page,
  type SetPasswordInvitation,
  type UserQuery,
  type UserSummary,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { UsersService } from './users.service';

const userId = new IdPipe('User');

@Roles('admin')
@Controller('api/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Query(new ZodPipe(userQuerySchema)) query: UserQuery): Promise<Page<UserSummary>> {
    return this.users.list(query);
  }

  @Post()
  invite(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(inviteUserSchema)) input: InviteUserInput,
  ): Promise<SetPasswordInvitation> {
    return this.users.invite(auth, input);
  }

  @Get(':id')
  get(@Param('id', userId) id: string): Promise<UserSummary> {
    return this.users.get(id);
  }

  @Put(':id/role')
  changeRole(
    @Auth() auth: AuthContext,
    @Param('id', userId) id: string,
    @Body(new ZodPipe(changeRoleSchema)) input: ChangeRoleInput,
  ): Promise<UserSummary> {
    return this.users.changeRole(auth, id, input);
  }

  @Post(':id/disable')
  @HttpCode(200)
  disable(@Auth() auth: AuthContext, @Param('id', userId) id: string): Promise<UserSummary> {
    return this.users.disable(auth, id);
  }

  @Post(':id/enable')
  @HttpCode(200)
  enable(@Auth() auth: AuthContext, @Param('id', userId) id: string): Promise<UserSummary> {
    return this.users.enable(auth, id);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(
    @Auth() auth: AuthContext,
    @Param('id', userId) id: string,
  ): Promise<SetPasswordInvitation> {
    return this.users.resetPassword(auth, id);
  }
}
