import { Injectable } from '@nestjs/common';
import { Prisma, Wilayah } from '@prisma/client';
import { plain } from '../common/serialize';
import { toWhatsApp } from '../parsing/values';
import { PrismaService } from '../prisma/prisma.service';

const SOURCE_KEY = 'REKAPITULASI';

interface Amount {
  nilai: number | null;
  modal: number | null;
}

interface RecapMeta {
  asOf?: string | null;
  modalPct?: number | null;
  sheetSubtotals?: Partial<Record<Wilayah, Amount>>;
  sheetTotal?: Amount | null;
  warnings?: string[];
}

const close = (a: number | null | undefined, b: number) => a === null || a === undefined ? null : Math.abs(a - b) < 1;

@Injectable()
export class RecapService {
  constructor(private readonly prisma: PrismaService) {}

  private async source() {
    const src = await this.prisma.sheetSource.findUnique({ where: { key: SOURCE_KEY } });
    return { src, meta: (src?.meta || {}) as RecapMeta };
  }

  /** Isi sheet REKAPITULASI PROYEK, dikelompokkan per wilayah, dengan pemeriksaan subtotal & total. */
  async get(q: { wilayah?: string; search?: string }) {
    const { src, meta } = await this.source();
    const all = await this.prisma.projectRecap.findMany({ where: { sheetKey: SOURCE_KEY }, orderBy: { rowNumber: 'asc' } });
    const needle = (q.search || '').trim().toLowerCase();
    const match = (r: (typeof all)[number]) =>
      !needle || [r.namaProyek, r.owner, r.lokasi, r.kontakNama].some((x) => x?.toLowerCase().includes(needle));

    const sum = (xs: typeof all, k: 'nilai' | 'modalAwal') => xs.reduce((s, x) => s + (x[k] ? Number(x[k]) : 0), 0);
    const shape = (r: (typeof all)[number]) => ({
      ...plain(r),
      whatsapp: (r.kontakTelepon || '').split(' ; ').map((t) => toWhatsApp(t)).filter(Boolean),
    });

    const groups = (['W1', 'W2'] as const)
      .filter((w) => !q.wilayah || q.wilayah === w)
      .map((w) => {
        const rowsAll = all.filter((r) => r.wilayah === w);
        const computed = { nilai: sum(rowsAll, 'nilai'), modal: sum(rowsAll, 'modalAwal') };
        const sheet = meta.sheetSubtotals?.[w] ?? null;
        return {
          wilayah: w,
          projects: rowsAll.length,
          noValue: rowsAll.filter((r) => r.nilai === null).length,
          rows: rowsAll.filter(match).map(shape),
          computed,
          sheet,
          matches: sheet ? close(sheet.nilai, computed.nilai) !== false && close(sheet.modal, computed.modal) !== false : null,
        };
      });

    const ungrouped = all.filter((r) => !r.wilayah);
    const computedTotal = { nilai: sum(all, 'nilai'), modal: sum(all, 'modalAwal') };
    const sheetTotal = meta.sheetTotal ?? null;
    return {
      available: !!src && src.lastStatus !== 'SKIPPED' && all.length > 0,
      status: src?.lastStatus ?? null,
      message: src?.lastError ?? null,
      title: src?.title ?? null,
      sheetName: src?.sheetName ?? 'REKAPITULASI PROYEK',
      asOf: meta.asOf ?? null,
      modalPct: meta.modalPct ?? null,
      lastSyncedAt: src?.lastSyncedAt ?? null,
      projects: all.length,
      noValue: all.filter((r) => r.nilai === null).length,
      groups,
      ungrouped: ungrouped.filter(match).map(shape),
      total: {
        computed: computedTotal,
        sheet: sheetTotal,
        matches: sheetTotal ? close(sheetTotal.nilai, computedTotal.nilai) !== false && close(sheetTotal.modal, computedTotal.modal) !== false : null,
      },
      warnings: meta.warnings ?? [],
    };
  }

  /** Ringkas untuk halaman Ringkasan. */
  async summary() {
    const { src, meta } = await this.source();
    const rows = await this.prisma.projectRecap.findMany({
      where: { sheetKey: SOURCE_KEY },
      select: { wilayah: true, nilai: true, modalAwal: true },
    });
    const n = (v: Prisma.Decimal | null) => (v ? Number(v) : 0);
    const by = (w: Wilayah) => rows.filter((r) => r.wilayah === w);
    return {
      available: !!src && src.lastStatus !== 'SKIPPED' && rows.length > 0,
      asOf: meta.asOf ?? null,
      modalPct: meta.modalPct ?? null,
      projects: rows.length,
      noValue: rows.filter((r) => r.nilai === null).length,
      nilai: rows.reduce((s, r) => s + n(r.nilai), 0),
      modal: rows.reduce((s, r) => s + n(r.modalAwal), 0),
      perWilayah: (['W1', 'W2'] as const).map((w) => ({
        wilayah: w,
        projects: by(w).length,
        nilai: by(w).reduce((s, r) => s + n(r.nilai), 0),
        modal: by(w).reduce((s, r) => s + n(r.modalAwal), 0),
      })),
    };
  }
}
