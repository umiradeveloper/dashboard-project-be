import { Injectable } from '@nestjs/common';
import { dateOnly, plain } from '../common/serialize';
import { referenceDate } from '../config/sources';
import { STAGES } from '../parsing/sheet-parsers';
import { PrismaService } from '../prisma/prisma.service';
import { RecapService } from '../recap/recap.service';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService, private readonly recap: RecapService) {}

  async summary() {
    const ref = referenceDate();
    const [projects, rekap, partners, sources, lastSync, rekapitulasi] = await Promise.all([
      this.prisma.busdevProject.findMany({ include: { milestones: true } }),
      this.prisma.rekapBusdev.findMany(),
      this.prisma.partner.findMany(),
      this.prisma.sheetSource.findMany(),
      this.prisma.syncLog.findFirst({ where: { status: { not: 'RUNNING' } }, orderBy: { id: 'desc' } }),
      this.recap.summary(),
    ]);

    const byW = (w: 'W1' | 'W2') => projects.filter((p) => p.wilayah === w);
    const rekapByW = (w: 'W1' | 'W2') => rekap.filter((r) => r.wilayah === w);
    const sum = (xs: { pagu: unknown }[]) => xs.reduce((s, x) => s + (x.pagu ? Number(x.pagu) : 0), 0);

    // Funnel: jumlah proyek yang sudah mencapai (>=) tiap tahapan
    const funnel = STAGES.map((s, i) => ({
      stage: s.key,
      label: s.label,
      short: s.short,
      W1: byW('W1').filter((p) => p.stageIndex >= i + 1).length,
      W2: byW('W2').filter((p) => p.stageIndex >= i + 1).length,
    }));

    // Distribusi posisi tahapan saat ini
    const stageDistribution = [
      { stage: 'NONE', label: 'Belum ada progres', total: projects.filter((p) => p.stageIndex === 0).length },
      ...STAGES.map((s) => ({ stage: s.key, label: s.label, total: projects.filter((p) => p.currentStage === s.key).length })),
    ];

    // Agenda: milestone terjadwal (masa depan) + yang baru lewat 7 hari
    const from = new Date(ref.getTime() - 7 * 86_400_000);
    const agenda = projects
      .flatMap((p) =>
        p.milestones
          .filter((m) => m.date && m.date >= from)
          .map((m) => ({
            projectId: p.id,
            namaProyek: p.namaProyek,
            lokasi: p.lokasi,
            wilayah: p.wilayah,
            stage: m.stage,
            label: STAGES.find((s) => s.key === m.stage)!.label,
            date: dateOnly(m.date),
            status: m.status,
          })),
      )
      .sort((a, b) => a.date!.localeCompare(b.date!));

    // Beban PIC
    const picCount = new Map<string, { total: number; W1: number; W2: number }>();
    projects.forEach((p) =>
      (p.picList as string[]).forEach((n) => {
        const k = n;
        const cur = picCount.get(k) || { total: 0, W1: 0, W2: 0 };
        cur.total++;
        cur[p.wilayah]++;
        picCount.set(k, cur);
      }),
    );
    const picWorkload = [...picCount.entries()]
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      .slice(0, 12);

    const topProjects = [...rekap]
      .filter((r) => r.pagu)
      .sort((a, b) => Number(b.pagu) - Number(a.pagu))
      .slice(0, 8)
      .map((r) => ({ namaProyek: r.namaProyek, lokasi: r.lokasi, wilayah: r.wilayah, pagu: Number(r.pagu) }));

    const sheetTotal = (key: string) => {
      const m = sources.find((s) => s.key === key)?.meta as { sheetTotal?: number } | null;
      return m?.sheetTotal ?? null;
    };

    const inv = partners.filter((p) => p.type === 'INVESTOR');
    const jo = partners.filter((p) => p.type === 'JO');
    const key = (p: { nama: string | null; perusahaan: string | null }) => `${p.nama || ''}|${p.perusahaan || ''}`.toLowerCase().trim();
    const joKeys = new Set(jo.map(key));
    const count = (vals: string[]) => {
      const m = new Map<string, number>();
      vals.forEach((v) => m.set(v, (m.get(v) || 0) + 1));
      return [...m.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
    };
    const jab = (j: string | null) => {
      if (!j) return 'Belum diisi';
      const t = j.split(',')[0].trim();
      return t.charAt(0).toUpperCase() + t.slice(1);
    };

    return {
      referenceDate: dateOnly(ref),
      lastSync: plain(lastSync),
      busdev: {
        totalProjects: projects.length,
        active: projects.filter((p) => p.status === 'AKTIF').length,
        lost: projects.filter((p) => p.status === 'KALAH').length,
        withPenawaran: projects.filter((p) => p.stageIndex >= 5).length,
        reachedLoa: projects.filter((p) => p.stageIndex >= 7).length,
        inProgress: projects.filter((p) => p.status === 'AKTIF' && p.milestones.some((m) => m.status === 'IN_PROGRESS')).length,
        perWilayah: (['W1', 'W2'] as const).map((w) => ({
          wilayah: w,
          projects: byW(w).length,
          pipelinePagu: sum(rekapByW(w)),
          sheetTotal: sheetTotal(w === 'W1' ? 'REKAP1' : 'REKAP2'),
          rekapRows: rekapByW(w).length,
          needMeeting: rekapByW(w).filter((r) => /perlu bertemu/i.test(r.keterangan || '')).length,
          paguUnknown: rekapByW(w).filter((r) => !r.pagu).length,
        })),
        pipelinePagu: sum(rekap),
        needMeeting: rekap.filter((r) => /perlu bertemu/i.test(r.keterangan || '')).length,
        funnel,
        stageDistribution,
        agenda,
        upcoming: agenda.filter((a) => a.status === 'SCHEDULED').length,
        picWorkload,
        topProjects,
      },
      rekapitulasi,
      partners: {
        investor: inv.length,
        jo: jo.length,
        inBoth: inv.filter((p) => joKeys.has(key(p))).length,
        withPhone: partners.filter((p) => (p.teleponList as string[]).length > 0).length,
        bySumber: count(partners.flatMap((p) => p.sumberList as string[])).slice(0, 8),
        byJabatan: count(partners.map((p) => jab(p.jabatan))).slice(0, 6),
        byBidang: count(partners.filter((p) => p.bidangUsaha).map((p) => p.bidangUsaha!.trim())).slice(0, 8),
      },
    };
  }

  async rekap(wilayah?: string) {
    const where = wilayah === 'W1' || wilayah === 'W2' ? { wilayah: wilayah as 'W1' | 'W2' } : {};
    const rows = await this.prisma.rekapBusdev.findMany({ where, orderBy: [{ wilayah: 'asc' }, { rowNumber: 'asc' }] });
    const sources = await this.prisma.sheetSource.findMany({ where: { kind: 'REKAP' } });
    const groups = (['W1', 'W2'] as const)
      .filter((w) => !('wilayah' in where) || where.wilayah === w)
      .map((w) => {
        const items = rows.filter((r) => r.wilayah === w);
        const src = sources.find((s) => s.key === (w === 'W1' ? 'REKAP1' : 'REKAP2'));
        const meta = (src?.meta || {}) as { sheetTotal?: number };
        const computedTotal = items.reduce((s, r) => s + (r.pagu ? Number(r.pagu) : 0), 0);
        return {
          wilayah: w,
          title: src?.title ?? null,
          rows: plain(items),
          computedTotal,
          sheetTotal: meta.sheetTotal ?? null,
          totalMatches: meta.sheetTotal == null ? null : Math.abs(meta.sheetTotal - computedTotal) < 1,
        };
      });
    return { groups };
  }
}
