import {
  changePasswordSchema,
  loginSchema,
  setPasswordSchema,
  type ChangePasswordInput,
  type CurrentUser,
  type LoginInput,
  type SetPasswordInput,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Public } from '../../platform/auth/decorators';
import { UnauthorizedError } from '../../platform/http/errors';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PasswordsService } from './passwords.service';
import { SESSION_COOKIE } from './session.guard';
import { SESSION_LIFETIME_MS, SessionsService } from './sessions.service';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly passwords: PasswordsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) input: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: CurrentUser }> {
    const { token, user } = await this.sessions.login(input.email, input.password, req.ip ?? null);
    this.setCookie(res, token);
    return { user };
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token === 'string') await this.sessions.logout(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Get('me')
  async me(@Req() req: Request): Promise<{ user: CurrentUser }> {
    const user = await this.sessions.resolve(String(req.cookies?.[SESSION_COOKIE]));
    if (!user) throw new UnauthorizedError();
    return { user };
  }

  /** Signs out every other device. This one gets a new session. */
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(changePasswordSchema)) input: ChangePasswordInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    this.setCookie(res, await this.passwords.change(auth, input));
  }

  /** For the link from an invitation or a reset. The user signs in afterwards. */
  @Public()
  @Post('set-password')
  @HttpCode(204)
  async setPassword(
    @Body(new ZodPipe(setPasswordSchema)) input: SetPasswordInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.passwords.setWithLink(input, req.ip ?? null);
  }

  private setCookie(res: Response, token: string): void {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.WEB_ORIGIN.startsWith('https://'),
      maxAge: SESSION_LIFETIME_MS,
      path: '/',
    });
  }
}
