import { Logger } from '@nestjs/common';
import type { CookieOptions } from 'express';

export const SESSION_COOKIE = 'umira_session';

let warned = false;

/** Rahasia penanda tangan sesi. Wajib di produksi; di dev memakai nilai sementara + peringatan. */
export function jwtSecret(env = process.env): string {
  const s = env.JWT_SECRET;
  if (s && s.length >= 32) return s;
  if (env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET wajib diisi (minimal 32 karakter) di produksi.');
  }
  if (!warned) {
    Logger.warn('JWT_SECRET belum diatur / kurang dari 32 karakter — memakai rahasia sementara (khusus development).', 'Auth');
    warned = true;
  }
  return 'dev-only-secret-ganti-di-env-umira-monitoring-0000';
}

export function sessionHours(env = process.env): number {
  const h = Number(env.SESSION_HOURS || 12);
  return Number.isFinite(h) && h > 0 ? h : 12;
}

export function cookieOptions(env = process.env): CookieOptions {
  const secure = env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production';
  return {
    httpOnly: true, // tidak bisa dibaca JavaScript di browser
    sameSite: 'lax', // tidak dikirim pada POST lintas situs (mencegah CSRF)
    secure,
    path: '/',
    maxAge: sessionHours(env) * 3600_000,
  };
}
