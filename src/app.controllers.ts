import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { cookieOptions, SESSION_COOKIE } from './auth/auth.config';
import { AllowSyncToken, CurrentUser, Public, SessionUser } from './auth/auth.decorators';
import { AuthService, sessionInfo } from './auth/auth.service';
import { CreateUserInput, UpdateUserInput, UsersService } from './users/users.service';
import { BusdevQuery, BusdevService } from './busdev/busdev.service';
import { plain } from './common/serialize';
import { buildSources } from './config/sources';
import { DashboardService } from './dashboard/dashboard.service';
import { PartnerQuery, PartnersService } from './partners/partners.service';
import { PrismaService } from './prisma/prisma.service';
import { RecapService } from './recap/recap.service';
import { SyncService } from './sync/sync.service';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', db: 'up', time: new Date().toISOString() };
  }
}

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}
  @Get('summary')
  summary() {
    return this.svc.summary();
  }
}

@Controller('busdev')
export class BusdevController {
  constructor(private readonly svc: BusdevService) {}
  @Get()
  list(@Query() q: BusdevQuery) {
    return this.svc.list(q);
  }
  @Get('pics')
  pics() {
    return this.svc.pics();
  }
  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.svc.get(id);
  }
}

@Controller('rekap')
export class RekapController {
  constructor(private readonly svc: DashboardService) {}
  @Get()
  list(@Query('wilayah') wilayah?: string) {
    return this.svc.rekap(wilayah);
  }
}

@Controller('rekapitulasi')
export class RecapController {
  constructor(private readonly svc: RecapService) {}
  @Get()
  get(@Query('wilayah') wilayah?: string, @Query('search') search?: string) {
    return this.svc.get({ wilayah: wilayah === 'W1' || wilayah === 'W2' ? wilayah : undefined, search });
  }
}

@Controller('partners')
export class PartnersController {
  constructor(private readonly svc: PartnersService) {}
  @Get()
  list(@Query() q: PartnerQuery) {
    return this.svc.list(q);
  }
  @Get('facets')
  facets() {
    return this.svc.facets();
  }
}

@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService, private readonly prisma: PrismaService) {}

  @Get('status')
  async status() {
    const defs = buildSources();
    const rows = await this.prisma.sheetSource.findMany();
    return {
      running: this.sync.isRunning(),
      source: process.env.SHEETS_SOURCE || 'google',
      intervalMinutes: Number(process.env.SYNC_INTERVAL_MINUTES || 0),
      sheets: defs.map((d) => {
        const r = rows.find((x) => x.key === d.key);
        return {
          key: d.key,
          label: d.label,
          sheetName: d.sheetName,
          workbook: d.workbook,
          kind: d.kind,
          spreadsheetId: r?.spreadsheetId ?? null,
          rowCount: r?.rowCount ?? 0,
          hidden: r?.hidden ?? false,
          lastSyncedAt: r?.lastSyncedAt ?? null,
          lastStatus: r?.lastStatus ?? null,
          lastError: r?.lastError ?? null,
        };
      }),
    };
  }

  @Get('logs')
  async logs() {
    return plain(await this.prisma.syncLog.findMany({ orderBy: { id: 'desc' }, take: 20 }));
  }

  /** Pengguna yang sudah login, atau skrip/cron dengan header x-sync-token. */
  @Post()
  @HttpCode(200)
  @AllowSyncToken()
  run() {
    return this.sync.syncAll('MANUAL');
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: { email?: unknown; password?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { user, token } = await this.auth.login(body?.email, body?.password, req.ip || 'unknown');
    res.cookie(SESSION_COOKIE, token, cookieOptions());
    return { user, ...sessionInfo(token) };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    const { maxAge: _m, ...opts } = cookieOptions();
    res.clearCookie(SESSION_COOKIE, opts);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: SessionUser) {
    const { exp, ...rest } = user;
    return {
      user: rest,
      expiresAt: exp ? new Date(exp * 1000).toISOString() : null,
      serverTime: new Date().toISOString(),
    };
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: SessionUser,
    @Body() body: { currentPassword?: unknown; newPassword?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.auth.changePassword(user.id, body?.currentPassword, body?.newPassword);
    res.cookie(SESSION_COOKIE, out.token, cookieOptions());
    return { user: out.user, ...sessionInfo(out.token) };
  }
}

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list();
  }

  @Post()
  create(@Body() body: CreateUserInput) {
    return this.users.create(body || {});
  }

  @Patch(':id')
  update(@CurrentUser() me: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: UpdateUserInput) {
    return this.users.update(me.id, id, body || {});
  }
}
