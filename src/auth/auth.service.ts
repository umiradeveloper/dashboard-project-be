import { BadRequestException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { User } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { PrismaService } from '../prisma/prisma.service';
import { jwtSecret, sessionHours } from './auth.config';
import { SessionUser } from './auth.decorators';
import { LoginLimiter } from './login-limiter';
import { hashPassword, normalizeEmail, passwordProblem, verifyPassword } from './password';

interface TokenPayload {
  sub: number;
  tv: number;
  exp?: number;
}

/** Info sesi untuk browser: kapan berakhir + jam server (agar selisih jam komputer tidak berpengaruh). */
export function sessionInfo(token: string) {
  const exp = (jwt.decode(token) as TokenPayload | null)?.exp;
  return { expiresAt: exp ? new Date(exp * 1000).toISOString() : null, serverTime: new Date().toISOString() };
}

export function publicUser(u: User) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

@Injectable()
export class AuthService {
  readonly limiter = new LoginLimiter();

  constructor(private readonly prisma: PrismaService) {}

  issueToken(u: Pick<User, 'id' | 'tokenVersion'>): string {
    const payload: TokenPayload = { sub: u.id, tv: u.tokenVersion };
    return jwt.sign(payload, jwtSecret(), { expiresIn: `${sessionHours()}h`, issuer: 'umira-monitoring' });
  }

  async login(emailRaw: unknown, password: unknown, ip: string) {
    const email = normalizeEmail(emailRaw);
    if (!email || typeof password !== 'string' || !password) {
      throw new BadRequestException('Isi email dan password.');
    }
    const lockMs = this.limiter.lockedFor(ip, email);
    if (lockMs > 0) {
      const menit = Math.ceil(lockMs / 60_000);
      throw new HttpException(`Terlalu banyak percobaan gagal. Coba lagi dalam ${menit} menit.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const user = await this.prisma.user.findUnique({ where: { email } });
    const ok = await verifyPassword(password, user?.passwordHash);
    if (!user || !ok) {
      this.limiter.fail(ip, email);
      throw new UnauthorizedException('Email atau password salah.');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('Akun ini dinonaktifkan. Hubungi pengelola dashboard.');
    }
    this.limiter.reset(ip, email);
    const updated = await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return { user: publicUser(updated), token: this.issueToken(updated) };
  }

  /** Memeriksa token sesi; null bila tidak sah, kedaluwarsa, akun nonaktif, atau password sudah diganti. */
  async verify(token: string | undefined): Promise<SessionUser | null> {
    if (!token) return null;
    let payload: TokenPayload;
    try {
      payload = jwt.verify(token, jwtSecret(), { issuer: 'umira-monitoring' }) as unknown as TokenPayload;
    } catch {
      return null;
    }
    const user = await this.prisma.user.findUnique({ where: { id: Number(payload.sub) } });
    if (!user || !user.isActive || user.tokenVersion !== payload.tv) return null;
    return { id: user.id, email: user.email, name: user.name, exp: payload.exp };
  }

  async changePassword(userId: number, current: unknown, next: unknown) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    if (typeof current !== 'string' || !(await verifyPassword(current, user.passwordHash))) {
      throw new BadRequestException('Password saat ini salah.');
    }
    const problem = passwordProblem(next);
    if (problem) throw new BadRequestException(problem);
    if (current === next) throw new BadRequestException('Password baru harus berbeda dari password saat ini.');
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hashPassword(next as string), tokenVersion: { increment: 1 } },
    });
    // sesi lain otomatis berakhir; sesi yang sedang dipakai diberi token baru
    return { user: publicUser(updated), token: this.issueToken(updated) };
  }
}
