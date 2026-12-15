import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Wilayah } from '@prisma/client';
import { dateOnly, plain } from '../common/serialize';
import { STAGES } from '../parsing/sheet-parsers';
import { PrismaService } from '../prisma/prisma.service';

export interface BusdevQuery {
  wilayah?: string;
  search?: string;
  stage?: string;
  pic?: string;
  status?: string;
}

const STAGE_KEYS = STAGES.map((s) => s.key) as string[];

@Injectable()
export class BusdevService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: BusdevQuery) {
    const where: Prisma.BusdevProjectWhereInput = {};
    if (q.wilayah === 'W1' || q.wilayah === 'W2') where.wilayah = q.wilayah as Wilayah;
    if (q.status === 'AKTIF' || q.status === 'KALAH') where.status = q.status;
    if (q.stage && STAGE_KEYS.includes(q.stage)) where.currentStage = q.stage as any;
    if (q.stage === 'NONE') where.stageIndex = 0;
    if (q.search) {
      where.OR = [
        { namaProyek: { contains: q.search } },
        { lokasi: { contains: q.search } },
        { pic: { contains: q.search } },
      ];
    }
    if (q.pic) where.pic = { contains: q.pic };
    const rows = await this.prisma.busdevProject.findMany({
      where,
      include: { milestones: { orderBy: { order: 'asc' } } },
      orderBy: [{ wilayah: 'asc' }, { rowNumber: 'asc' }],
    });
    return rows.map((r) => this.shape(r));
  }

  async get(id: number) {
    const r = await this.prisma.busdevProject.findUnique({
      where: { id },
      include: { milestones: { orderBy: { order: 'asc' } } },
    });
    if (!r) throw new NotFoundException(`Proyek #${id} tidak ditemukan`);
    return this.shape(r);
  }

  async pics() {
    const rows = await this.prisma.busdevProject.findMany({ select: { picList: true } });
    const set = new Set<string>();
    rows.forEach((r) => (r.picList as string[]).forEach((p) => set.add(p)));
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  shape(r: Prisma.BusdevProjectGetPayload<{ include: { milestones: true } }>) {
    const stage = STAGES.find((s) => s.key === r.currentStage);
    const next = r.milestones
      .filter((m) => m.status === 'SCHEDULED' && m.date)
      .sort((a, b) => a.date!.getTime() - b.date!.getTime())[0];
    return {
      ...plain(r),
      projectStart: dateOnly(r.projectStart),
      currentStageLabel: stage?.label ?? 'Belum mulai',
      progressPct: Math.round((r.stageIndex / STAGES.length) * 100),
      inProgress: r.milestones
        .filter((m) => m.status === 'IN_PROGRESS')
        .map((m) => STAGES.find((s) => s.key === m.stage)!.label),
      nextAgenda: next
        ? { stage: next.stage, label: STAGES.find((s) => s.key === next.stage)!.label, date: dateOnly(next.date) }
        : null,
      milestones: r.milestones.map((m) => ({
        stage: m.stage,
        label: STAGES.find((s) => s.key === m.stage)!.label,
        order: m.order,
        rawValue: m.rawValue,
        date: dateOnly(m.date),
        status: m.status,
      })),
    };
  }
}
