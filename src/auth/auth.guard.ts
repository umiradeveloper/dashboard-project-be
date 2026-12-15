import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { SESSION_COOKIE } from './auth.config';
import { ALLOW_SYNC_TOKEN, IS_PUBLIC } from './auth.decorators';
import { AuthService } from './auth.service';

/** Guard global: semua endpoint wajib login kecuali yang ditandai @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: unknown }>();

    if (this.reflector.getAllAndOverride<boolean>(ALLOW_SYNC_TOKEN, targets)) {
      const expected = process.env.SYNC_TOKEN;
      const given = req.headers['x-sync-token'];
      if (expected && given === expected) return true;
    }

    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined;
    const token = (req.cookies?.[SESSION_COOKIE] as string | undefined) || bearer;
    const user = await this.auth.verify(token);
    if (!user) throw new UnauthorizedException('Sesi berakhir atau belum login. Silakan masuk kembali.');
    req.user = user;
    return true;
  }
}
