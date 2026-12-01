import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plain } from '../common/serialize';
import { toWhatsApp } from '../parsing/values';
import { PrismaService } from '../prisma/prisma.service';

export interface PartnerQuery {
  type?: string;
  search?: string;
  sumber?: string;
  jabatan?: string;
}

@Injectable()
export class PartnersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: PartnerQuery) {
    const where: Prisma.PartnerWhereInput = {};
    if (q.type === 'INVESTOR' || q.type === 'JO') where.type = q.type;
    if (q.search) {
      where.OR = [
        { nama: { contains: q.search } },
        { perusahaan: { contains: q.search } },
        { alamat: { contains: q.search } },
        { bidangUsaha: { contains: q.search } },
        { jabatan: { contains: q.search } },
      ];
    }
    if (q.sumber) where.sumber = { contains: q.sumber };
    if (q.jabatan) where.jabatan = { contains: q.jabatan };
    const rows = await this.prisma.partner.findMany({ where, orderBy: [{ type: 'asc' }, { rowNumber: 'asc' }] });

    // tandai kontak yang tercatat di kedua sheet (Investor & JO)
    const all = await this.prisma.partner.findMany({ select: { type: true, nama: true, perusahaan: true } });
    const keyOf = (p: { nama: string | null; perusahaan: string | null }) =>
      `${(p.nama || '').toLowerCase().trim()}|${(p.perusahaan || '').toLowerCase().trim()}`;
    const inv = new Set(all.filter((p) => p.type === 'INVESTOR').map(keyOf));
    const jo = new Set(all.filter((p) => p.type === 'JO').map(keyOf));

    return rows.map((r) => ({
      ...plain(r),
      displayName: r.nama || r.perusahaan,
      whatsapp: (r.teleponList as string[]).map(toWhatsApp).filter(Boolean),
      inBoth: inv.has(keyOf(r)) && jo.has(keyOf(r)),
    }));
  }

  async facets() {
    const rows = await this.prisma.partner.findMany({ select: { sumberList: true, jabatan: true, bidangUsaha: true } });
    const count = (vals: (string | null | undefined)[]) => {
      const m = new Map<string, number>();
      vals.filter(Boolean).forEach((v) => m.set(v!, (m.get(v!) || 0) + 1));
      return [...m.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
    };
    return {
      sumber: count(rows.flatMap((r) => r.sumberList as string[])),
      jabatan: count(rows.map((r) => r.jabatan?.split(',')[0].trim())),
      bidangUsaha: count(rows.map((r) => r.bidangUsaha)),
    };
  }
}
