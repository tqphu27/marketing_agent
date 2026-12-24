import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  logoutResponseSchema, meResponseSchema, otpRequestResponseSchema, otpRequestSchema,
  otpVerifyResponseSchema, otpVerifySchema, signupSchema,
} from '@campaign/shared';
import type { CookieOptions, Response } from 'express';
import type { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { ApiError, type ApiRequest, ZodBody } from '../../core/http';
import { BeforeTotp, Public, SESSION_COOKIE } from './access.guard';
import { AuthService } from './auth.service';

export const sessionCookieOptions = (config: Config): CookieOptions => ({
  httpOnly: true,
  secure: new URL(config.WEB_ORIGIN).protocol === 'https:',
  sameSite: 'lax',
  path: '/',
});

@Controller('auth')
export class AuthController {
  private readonly cookieOptions: CookieOptions;

  constructor(private readonly auth: AuthService, @Inject(CONFIG) config: Config) {
    this.cookieOptions = sessionCookieOptions(config);
  }

  @Public()
  @Post('otp/request')
  @HttpCode(200)
  async request(@Body(new ZodBody(otpRequestSchema)) body: z.infer<typeof otpRequestSchema>, @Req() request: ApiRequest) {
    return otpRequestResponseSchema.parse(await this.auth.requestOtp(body.identifier, request.requestId));
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  async verify(
    @Body(new ZodBody(otpVerifySchema)) body: z.infer<typeof otpVerifySchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.verifyOtp(body.identifier, body.code);
    if (result.kind === 'signup_required') {
      return otpVerifyResponseSchema.parse({ status: result.kind, signupToken: result.signupToken });
    }
    response.cookie(SESSION_COOKIE, result.session.token, { ...this.cookieOptions, expires: result.session.expiresAt });
    if (result.session.next) return otpVerifyResponseSchema.parse({ status: result.session.next });
    return otpVerifyResponseSchema.parse({ status: result.kind, user: result.session.user });
  }

  @Public()
  @Post('signup')
  async signup(@Body(new ZodBody(signupSchema)) body: z.infer<typeof signupSchema>, @Res({ passthrough: true }) response: Response) {
    const { user, token, expiresAt } = await this.auth.signup(body);
    response.cookie(SESSION_COOKIE, token, { ...this.cookieOptions, expires: expiresAt });
    return meResponseSchema.parse({ user });
  }

  @Get('me')
  me(@Req() request: ApiRequest) {
    return meResponseSchema.parse({ user: this.session(request).user });
  }

  @BeforeTotp()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() request: ApiRequest, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(this.session(request).id);
    response.clearCookie(SESSION_COOKIE, this.cookieOptions);
    return logoutResponseSchema.parse({ success: true });
  }

  private session(request: ApiRequest) {
    if (!request.session) throw new ApiError(401, 'UNAUTHENTICATED', 'Bạn cần đăng nhập.');
    return request.session;
  }
}
