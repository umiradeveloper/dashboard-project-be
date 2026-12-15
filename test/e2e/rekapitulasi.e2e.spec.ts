/**
 * E2E rekapitulasi proyek: Google Sheets (tiruan) berisi file Busdev 11 Des 2026
 * yang sudah punya tab "REKAPITULASI PROYEK" → MySQL → API.
 */
import * as path from 'path';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'mysql://umira:umira_pass@localhost:3306/umira_monitoring_test';
process.env.SHEETS_SOURCE = 'google';
process.env.GOOGLE_SHEET_BUSDEV_ID = 'busdev-sheet-id';
process.env.GOOGLE_SHEET_INVESTOR_ID = 'investor-sheet-id';
process.env.REFERENCE_DATE = '2026-11-27';
process.env.SYNC_TOKEN = 'rahasia-uji';
process.env.SYNC_INTERVAL_MINUTES = '0';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'e2e-secret-0123456789abcdef0123456789abcdef';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { configureApp } from '../../src/main';
import { Grid } from '../../src/parsing/sheet-parsers';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SHEETS_GATEWAY, SheetsGateway } from '../../src/sheets/sheets.gateway';
import { XlsxSheetsGateway } from '../../src/sheets/xlsx.gateway';

class FakeGoogle implements SheetsGateway {
  readonly name = 'google';
  busdevFile = 'Monitoring_Busdev_20261211.xlsx';
  private xlsx = new XlsxSheetsGateway(path.join(__dirname, '..', 'fixtures'));
  private file(id: string) {
    return id === 'busdev-sheet-id' ? this.busdevFile : 'Monitoring_Investor.xlsx';
  }
  readSheets(id: string, sheets: string[]): Promise<Record<string, Grid>> {
    return this.xlsx.readSheets(this.file(id), sheets);
  }
  hiddenSheets(id: string): string[] {
    return this.xlsx.hiddenSheets(this.file(id));
  }
}

describe('E2E Rekapitulasi Proyek', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agent: ReturnType<typeof request.agent>;
  const gw = new FakeGoogle();
  const TOKEN = { 'x-sync-token': 'rahasia-uji' };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(SHEETS_GATEWAY).useValue(gw).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.user.deleteMany();
    await prisma.user.create({ data: { email: 'rekap@umira.co.id', name: 'Uji Rekap', passwordHash: await hashPassword('Rahasia123') } });
    agent = request.agent(app.getHttpServer());
    await agent.post('/api/auth/login').send({ email: 'rekap@umira.co.id', password: 'Rahasia123' }).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('RK-01 sinkronisasi membaca 7 tab, termasuk REKAPITULASI PROYEK', async () => {
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(res.body.status).toBe('SUCCESS');
    const rows = Object.fromEntries(res.body.sources.map((s: any) => [s.key, s.rows]));
    expect(rows).toEqual({ BD1: 17, BD2: 27, REKAP1: 17, REKAP2: 27, REKAPITULASI: 20, INV: 35, JO: 20 });
    const rk = res.body.sources.find((s: any) => s.key === 'REKAPITULASI');
    expect(rk.warnings).toContain('No 19 dipakai 2 kali: Interkoneksi 20 KV dengan sistem kelistrikan PIM & Hotel Gadjah Mada Ponorogo');
  });

  it('RK-02 GET /api/rekapitulasi wajib login', async () => {
    await request(app.getHttpServer()).get('/api/rekapitulasi').expect(401);
  });

  it('RK-03 isi rekapitulasi: tanggal update, kelompok wilayah, subtotal & total cocok dengan sheet', async () => {
    const b = (await agent.get('/api/rekapitulasi').expect(200)).body;
    expect(b).toMatchObject({ available: true, asOf: '2026-12-11', modalPct: 30, projects: 20, noValue: 3 });
    expect(b.title).toBe('REKAPITULASI PROYEK UPDATE 11 DESEMBER 2026');
    const [w1, w2] = b.groups;
    expect([w1.wilayah, w1.projects, w1.computed.nilai, w1.matches]).toEqual(['W1', 8, 65659973835, true]);
    expect([w2.wilayah, w2.projects, w2.computed.nilai, w2.matches]).toEqual(['W2', 12, 376381655744, true]);
    expect(b.total.computed.nilai).toBe(442041629579);
    expect(b.total.sheet.nilai).toBe(442041629579);
    expect(b.total.matches).toBe(true);
    expect(b.ungrouped).toEqual([]);
  });

  it('RK-04 baris berisi nilai, modal awal 30%, kontak terpecah & tautan WhatsApp', async () => {
    const b = (await agent.get('/api/rekapitulasi?search=Bobobox').expect(200)).body;
    const row = b.groups[0].rows[0];
    expect(row).toMatchObject({
      no: 5, namaProyek: 'Resort Bobobox', owner: 'Bobobox', lokasi: 'Bandar Lampung', nilai: 3900472000, modalAwal: 1170141600,
      kontakNama: 'Bpk Vherel', kontakJabatan: 'Koordinator', kontakTelepon: '081312972510', whatsapp: ['6281312972510'],
    });
    expect(b.groups[1].rows).toEqual([]); // hasil cari di Wilayah 2 kosong, subtotal tetap utuh
    expect(b.groups[1].computed.nilai).toBe(376381655744);
  });

  it('RK-05 filter wilayah & pencarian owner/lokasi', async () => {
    const w2 = (await agent.get('/api/rekapitulasi?wilayah=W2').expect(200)).body;
    expect(w2.groups.map((g: any) => g.wilayah)).toEqual(['W2']);
    const ponorogo = (await agent.get('/api/rekapitulasi?search=ponorogo').expect(200)).body;
    expect(ponorogo.groups[1].rows.map((r: any) => r.namaProyek)).toEqual(['Hotel Gadjah Mada Ponorogo']);
  });

  it('RK-06 ringkasan dashboard memuat rekapitulasi & status WIP/LOST', async () => {
    const s = (await agent.get('/api/dashboard/summary').expect(200)).body;
    expect(s.rekapitulasi).toMatchObject({ available: true, asOf: '2026-12-11', projects: 20, nilai: 442041629579 });
    expect(Math.round(s.rekapitulasi.modal)).toBe(132612488874);
    expect(s.busdev.totalProjects).toBe(44);
    expect(s.busdev.inProgress).toBeGreaterThanOrEqual(2);
    const pos = (await agent.get('/api/busdev?search=Pos Security').expect(200)).body[0];
    expect(pos.status).toBe('KALAH');
    expect(pos.milestones.find((m: any) => m.stage === 'KLARIFIKASI_NEGO').status).toBe('LOST');
    const parkir = (await agent.get('/api/busdev?search=Parkir Pasar').expect(200)).body[0];
    expect(parkir.inProgress).toEqual(['Klarifikasi & Nego']);
  });

  it('RK-07 spreadsheet tanpa tab REKAPITULASI: dilewati, sync tetap SUCCESS, halaman memberi tahu', async () => {
    gw.busdevFile = 'Monitoring_Busdev.xlsx';
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(res.body.status).toBe('SUCCESS');
    const rk = res.body.sources.find((s: any) => s.key === 'REKAPITULASI');
    expect(rk.status).toBe('SKIPPED');
    const b = (await agent.get('/api/rekapitulasi').expect(200)).body;
    expect(b.available).toBe(false);
    expect(b.status).toBe('SKIPPED');
    expect(b.message).toMatch(/Tab "REKAPITULASI PROYEK" tidak ditemukan/);
    gw.busdevFile = 'Monitoring_Busdev_20261211.xlsx';
    await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect((await agent.get('/api/rekapitulasi').expect(200)).body.available).toBe(true);
  });

  it('RK-08 tab yang disembunyikan di sheet ditandai hidden (data tetap tersinkron); dimunculkan lagi → tidak hidden', async () => {
    const hiddenOf = async () =>
      Object.fromEntries(((await agent.get('/api/sync/status').expect(200)).body.sheets as Array<{ key: string; hidden: boolean }>).map((s) => [s.key, s.hidden]));
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(res.body.sources.filter((s: { hidden?: boolean }) => s.hidden).map((s: { key: string }) => s.key)).toEqual(['BD1', 'BD2', 'REKAP1', 'REKAP2']);
    expect(await hiddenOf()).toEqual({ BD1: true, BD2: true, REKAP1: true, REKAP2: true, REKAPITULASI: false, INV: false, JO: false });
    expect((await agent.get('/api/busdev').expect(200)).body.length).toBe(44); // datanya tetap ada

    gw.busdevFile = 'Monitoring_Busdev.xlsx'; // file lama: semua tab terlihat
    await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    const after = await hiddenOf();
    expect([after.BD1, after.BD2, after.REKAP1, after.REKAP2]).toEqual([false, false, false, false]);
    gw.busdevFile = 'Monitoring_Busdev_20261211.xlsx';
    await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
  });
});
