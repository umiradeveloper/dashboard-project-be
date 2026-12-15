import { ConflictException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, SyncStatus } from '@prisma/client';
import { buildSources, referenceDate, SourceDef, workbookIds } from '../config/sources';
import {
  Grid,
  parseBusdevSheet,
  parsePartnerSheet,
  parseRecapSheet,
  parseRekapSheet,
} from '../parsing/sheet-parsers';
import { PrismaService } from '../prisma/prisma.service';
import { SHEETS_GATEWAY, SheetsGateway } from '../sheets/sheets.gateway';

export interface SourceResult {
  key: string;
  label: string;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  rows: number;
  warnings: string[];
  error?: string;
  /** Tab disembunyikan di spreadsheet (data tetap disinkronkan, menu disembunyikan) */
  hidden?: boolean;
}

export interface SyncResult {
  logId: number;
  status: SyncStatus;
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
  referenceDate: string;
  gateway: string;
  sources: SourceResult[];
}

@Injectable()
export class SyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SyncService.name);
  private running = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SHEETS_GATEWAY) private readonly gateway: SheetsGateway,
  ) {}

  onModuleInit() {
    const minutes = Number(process.env.SYNC_INTERVAL_MINUTES || 0);
    if (minutes > 0 && process.env.NODE_ENV !== 'test') {
      this.logger.log(`Sinkronisasi otomatis tiap ${minutes} menit`);
      this.timer = setInterval(() => {
        this.syncAll('SCHEDULE').catch((e) => this.logger.error(e.message));
      }, minutes * 60_000);
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  isRunning() {
    return this.running;
  }

  async syncAll(trigger: 'MANUAL' | 'SCHEDULE' | 'CLI' = 'MANUAL'): Promise<SyncResult> {
    if (this.running) throw new ConflictException('Sinkronisasi sedang berjalan, coba lagi sebentar.');
    this.running = true;
    const startedAt = new Date();
    const ref = referenceDate();
    const log = await this.prisma.syncLog.create({ data: { trigger, status: 'RUNNING', startedAt } });
    const sources = buildSources();
    const ids = workbookIds();
    const results: SourceResult[] = [];

    try {
      for (const wb of ['busdev', 'investor'] as const) {
        const defs = sources.filter((s) => s.workbook === wb);
        let grids: Record<string, Grid> | null = null;
        let readError: string | null = null;
        let hidden = new Set<string>();
        try {
          grids = await this.gateway.readSheets(ids[wb], defs.map((d) => d.sheetName));
          hidden = new Set(this.gateway.hiddenSheets?.(ids[wb]) ?? []);
        } catch (e) {
          readError = humanizeError(e);
        }
        for (const def of defs) {
          if (!grids) {
            results.push({ key: def.key, label: def.label, status: 'FAILED', rows: 0, warnings: [], error: readError! });
            await this.markSource(def, ids[wb], 'FAILED', readError!);
            continue;
          }
          const grid = grids[def.sheetName];
          if (grid === undefined) {
            const msg = `Tab "${def.sheetName}" tidak ditemukan di spreadsheet`;
            if (def.optional) {
              results.push({ key: def.key, label: def.label, status: 'SKIPPED', rows: 0, warnings: [], error: `${msg} — dilewati` });
              await this.markSource(def, ids[wb], 'SKIPPED', `${msg}. Tambahkan tab ini bila ingin ditampilkan.`);
            } else {
              results.push({ key: def.key, label: def.label, status: 'FAILED', rows: 0, warnings: [], error: msg });
              await this.markSource(def, ids[wb], 'FAILED', msg);
            }
            continue;
          }
          try {
            const r = await this.applySource(def, ids[wb], grid, ref, hidden.has(def.sheetName));
            results.push(r);
          } catch (e) {
            const msg = humanizeError(e);
            results.push({ key: def.key, label: def.label, status: 'FAILED', rows: 0, warnings: [], error: msg });
            await this.markSource(def, ids[wb], 'FAILED', msg);
          }
        }
      }
    } finally {
      this.running = false;
    }

    const failed = results.filter((r) => r.status === 'FAILED').length;
    const skipped = results.filter((r) => r.status === 'SKIPPED').length;
    const counted = results.length - skipped;
    const status: SyncStatus = failed === 0 ? 'SUCCESS' : failed === counted ? 'FAILED' : 'PARTIAL';
    const finishedAt = new Date();
    const durationMs = finishedAt.getTime() - startedAt.getTime();
    const totalRows = results.reduce((s, r) => s + r.rows, 0);
    await this.prisma.syncLog.update({
      where: { id: log.id },
      data: {
        status,
        finishedAt,
        durationMs,
        message: `${counted - failed}/${counted} sheet berhasil, ${totalRows} baris${skipped ? `, ${skipped} tab dilewati` : ''}`,
        details: results as unknown as Prisma.InputJsonValue,
      },
    });
    this.logger.log(`Sinkronisasi ${status} (${durationMs} ms)`);
    return {
      logId: log.id,
      status,
      startedAt,
      finishedAt,
      durationMs,
      referenceDate: ref.toISOString().slice(0, 10),
      gateway: this.gateway.name,
      sources: results,
    };
  }

  private async markSource(def: SourceDef, spreadsheetId: string, status: SyncStatus, error: string | null) {
    await this.prisma.sheetSource.upsert({
      where: { key: def.key },
      create: {
        key: def.key, label: def.label, spreadsheetId, sheetName: def.sheetName, kind: def.kind,
        lastStatus: status, lastError: error, lastSyncedAt: new Date(),
      },
      update: { spreadsheetId, sheetName: def.sheetName, lastStatus: status, lastError: error, lastSyncedAt: new Date() },
    });
  }

  /** Mengganti isi tabel untuk 1 sheet secara atomik (transaksi). */
  private async applySource(def: SourceDef, spreadsheetId: string, grid: Grid, ref: Date, hidden = false): Promise<SourceResult> {
    if (!grid.length) throw new Error(`Tab "${def.sheetName}" kosong atau tidak ditemukan`);
    const syncedAt = new Date();
    let rows = 0;
    let warnings: string[] = [];
    let title: string | null = null;
    let meta: Prisma.InputJsonValue | undefined;

    if (def.kind === 'BUSDEV') {
      const parsed = parseBusdevSheet(grid, ref);
      rows = parsed.projects.length;
      warnings = parsed.warnings;
      title = parsed.title;
      await this.prisma.$transaction(
        async (tx) => {
          await tx.busdevProject.deleteMany({ where: { sheetKey: def.key } });
          for (const p of parsed.projects) {
            await tx.busdevProject.create({
              data: {
                sheetKey: def.key,
                wilayah: def.wilayah!,
                rowNumber: p.rowNumber,
                no: p.no,
                namaProyek: p.namaProyek,
                lokasi: p.lokasi,
                paguRaw: p.paguRaw,
                paguMin: p.paguMin,
                paguMax: p.paguMax,
                durasiRaw: p.durasiRaw,
                durasiBulan: p.durasiBulan,
                projectStartRaw: p.projectStartRaw,
                projectStart: p.projectStart,
                pic: p.pic,
                picList: p.picList,
                status: p.status,
                stageIndex: p.stageIndex,
                currentStage: p.currentStage,
                syncedAt,
                milestones: { create: p.milestones },
              },
            });
          }
        },
        { timeout: 60_000 },
      );
    } else if (def.kind === 'REKAP') {
      const parsed = parseRekapSheet(grid);
      rows = parsed.rows.length;
      warnings = parsed.warnings;
      title = parsed.title;
      meta = { sheetTotal: parsed.sheetTotal, computedTotal: parsed.computedTotal };
      await this.prisma.$transaction([
        this.prisma.rekapBusdev.deleteMany({ where: { sheetKey: def.key } }),
        this.prisma.rekapBusdev.createMany({
          data: parsed.rows.map((r) => ({ ...r, sheetKey: def.key, wilayah: def.wilayah!, syncedAt })),
        }),
      ]);
    } else if (def.kind === 'RECAP') {
      const parsed = parseRecapSheet(grid);
      rows = parsed.rows.length;
      warnings = parsed.warnings;
      title = parsed.title;
      meta = {
        asOf: parsed.asOf ? parsed.asOf.toISOString().slice(0, 10) : null,
        modalPct: parsed.modalPct,
        sheetSubtotals: parsed.sheetSubtotals,
        sheetTotal: parsed.sheetTotal,
        warnings: parsed.warnings,
      } as unknown as Prisma.InputJsonValue;
      await this.prisma.$transaction([
        this.prisma.projectRecap.deleteMany({ where: { sheetKey: def.key } }),
        this.prisma.projectRecap.createMany({ data: parsed.rows.map((r) => ({ ...r, sheetKey: def.key, syncedAt })) }),
      ]);
    } else {
      const parsed = parsePartnerSheet(grid);
      rows = parsed.rows.length;
      warnings = parsed.warnings;
      title = parsed.title;
      await this.prisma.$transaction([
        this.prisma.partner.deleteMany({ where: { sheetKey: def.key } }),
        this.prisma.partner.createMany({
          data: parsed.rows.map((r) => ({ ...r, sheetKey: def.key, type: def.partnerType!, syncedAt })),
        }),
      ]);
    }

    await this.prisma.sheetSource.upsert({
      where: { key: def.key },
      create: {
        key: def.key, label: def.label, spreadsheetId, sheetName: def.sheetName, kind: def.kind,
        title, rowCount: rows, hidden, meta, lastSyncedAt: syncedAt, lastStatus: 'SUCCESS', lastError: null,
      },
      update: {
        label: def.label, spreadsheetId, sheetName: def.sheetName, kind: def.kind,
        title, rowCount: rows, hidden, meta, lastSyncedAt: syncedAt, lastStatus: 'SUCCESS', lastError: null,
      },
    });
    return { key: def.key, label: def.label, status: 'SUCCESS', rows, warnings, ...(hidden ? { hidden } : {}) };
  }
}

function humanizeError(e: unknown): string {
  const err = e as { code?: number; message?: string; response?: { status?: number } };
  const code = err.code ?? err.response?.status;
  if (code === 403) return 'Akses ditolak Google (403). Pastikan sheet sudah di-share ke email service account dan Sheets API aktif.';
  if (code === 404) return 'Spreadsheet tidak ditemukan (404). Periksa GOOGLE_SHEET_*_ID.';
  if (code === 400 && /Unable to parse range/i.test(err.message || '')) return `Nama tab tidak ditemukan: ${err.message}`;
  return err.message || String(e);
}
