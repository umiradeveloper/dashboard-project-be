import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
export const ALLOW_SYNC_TOKEN = 'allowSyncToken';

/** Endpoint tanpa login (health, login). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Endpoint yang juga boleh dipanggil dengan header x-sync-token (untuk cron / skrip). */
export const AllowSyncToken = () => SetMetadata(ALLOW_SYNC_TOKEN, true);

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  /** Waktu sesi berakhir (epoch detik, dari token) */
  exp?: number;
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): SessionUser | undefined => {
  return ctx.switchToHttp().getRequest().user;
});
