import {
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { BusdevQuery, BusdevService } from './busdev/busdev.service';
import { plain } from './common/serialize';
import { buildSources } from './config/sources';
import { DashboardService } from './dashboard/dashboard.service';
import { PartnerQuery, PartnersService } from './partners/partners.service';
import { PrismaService } from './prisma/prisma.service';
import { SyncService } from './sync/sync.service';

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

  @Post()
  @HttpCode(200)
  run(@Headers('x-sync-token') token?: string) {
    const expected = process.env.SYNC_TOKEN;
    if (expected && token !== expected) throw new UnauthorizedException('Token sinkronisasi tidak valid');
    return this.sync.syncAll('MANUAL');
  }
}
