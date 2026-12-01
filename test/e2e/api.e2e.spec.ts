/**
 * Pengujian end-to-end: NestJS API + Prisma + MySQL nyata.
 * Google Sheets API disimulasikan oleh FakeGoogleGateway yang mengembalikan grid
 * dengan format identik respons batchGet (UNFORMATTED_VALUE + SERIAL_NUMBER),
 * berisi data dari 2 file Excel sumber.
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

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { Grid } from '../../src/parsing/sheet-parsers';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SHEETS_GATEWAY, SheetsGateway } from '../../src/sheets/sheets.gateway';
import { XlsxSheetsGateway } from '../../src/sheets/xlsx.gateway';

class FakeGoogleGateway implements SheetsGateway {
  readonly name = 'google';
  calls: Array<{ id: string; sheets: string[] }> = [];
  failWith: Record<string, any> = {};
  delayMs = 0;
  private xlsx = new XlsxSheetsGateway(path.join(__dirname, '..', 'fixtures'));
  async readSheets(id: string, sheets: string[]): Promise<Record<string, Grid>> {
    this.calls.push({ id, sheets });
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.failWith[id]) throw this.failWith[id];
    const file = id === 'busdev-sheet-id' ? 'Monitoring_Busdev.xlsx' : 'Monitoring_Investor.xlsx';
    return this.xlsx.readSheets(file, sheets);
  }
}

describe('E2E API Dashboard Monitoring', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const gw = new FakeGoogleGateway();
  const TOKEN = { 'x-sync-token': 'rahasia-uji' };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SHEETS_GATEWAY)
      .useValue(gw)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.busdevMilestone.deleteMany();
    await prisma.busdevProject.deleteMany();
    await prisma.rekapBusdev.deleteMany();
    await prisma.partner.deleteMany();
    await prisma.sheetSource.deleteMany();
    await prisma.syncLog.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  it('IT-01 GET /api/health → database terhubung', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('IT-02 POST /api/sync tanpa token → 401', async () => {
    await request(app.getHttpServer()).post('/api/sync').expect(401);
    await request(app.getHttpServer()).post('/api/sync').set('x-sync-token', 'salah').expect(401);
  });

  it('IT-03 POST /api/sync → 6 sheet tersinkron dari Google Sheets (2 panggilan batchGet)', async () => {
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(res.body.status).toBe('SUCCESS');
    expect(res.body.gateway).toBe('google');
    const rows = Object.fromEntries(res.body.sources.map((s: any) => [s.key, s.rows]));
    expect(rows).toEqual({ BD1: 17, BD2: 23, REKAP1: 16, REKAP2: 22, INV: 35, JO: 20 });
    expect(gw.calls).toEqual([
      { id: 'busdev-sheet-id', sheets: ['BD1', 'BD2', 'Rekap Busdev 1', 'Rekap Busdev 2'] },
      { id: 'investor-sheet-id', sheets: ['INV', 'JO'] },
    ]);
  });

  it('IT-04 data tersimpan di MySQL sesuai jumlah baris Excel', async () => {
    expect(await prisma.busdevProject.count()).toBe(40);
    expect(await prisma.rekapBusdev.count()).toBe(38);
    expect(await prisma.partner.count()).toBe(55);
    expect(await prisma.busdevMilestone.count()).toBeGreaterThan(40);
  });

  it('IT-05 sinkronisasi ulang bersifat idempoten (tidak menggandakan data)', async () => {
    await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(await prisma.busdevProject.count()).toBe(40);
    expect(await prisma.partner.count()).toBe(55);
  });

  it('IT-06 GET /api/dashboard/summary → KPI & total pagu sama dengan sheet', async () => {
    const res = await request(app.getHttpServer()).get('/api/dashboard/summary').expect(200);
    const b = res.body.busdev;
    expect(res.body.referenceDate).toBe('2026-11-27');
    expect(b.totalProjects).toBe(40);
    expect(b.lost).toBe(1);
    expect(b.pipelinePagu).toBe(692819000000 + 2707900000000);
    const w1 = b.perWilayah.find((w: any) => w.wilayah === 'W1');
    const w2 = b.perWilayah.find((w: any) => w.wilayah === 'W2');
    expect(w1.pipelinePagu).toBe(w1.sheetTotal);
    expect(w2.pipelinePagu).toBe(w2.sheetTotal);
    expect(b.needMeeting).toBe(11);
    expect(b.funnel).toHaveLength(10);
    expect(res.body.partners).toMatchObject({ investor: 35, jo: 20, inBoth: 10 });
    expect(res.body.lastSync.status).toBe('SUCCESS');
  });

  it('IT-07 agenda terurut tanggal & hanya berisi tanggal valid', async () => {
    const res = await request(app.getHttpServer()).get('/api/dashboard/summary').expect(200);
    const dates = res.body.busdev.agenda.map((a: any) => a.date);
    expect([...dates].sort()).toEqual(dates);
    dates.forEach((d: string) => expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/));
    expect(res.body.busdev.upcoming).toBeGreaterThan(0);
  });

  it('IT-08 GET /api/busdev filter wilayah, pencarian, PIC', async () => {
    const s = request(app.getHttpServer());
    expect((await s.get('/api/busdev?wilayah=W1').expect(200)).body).toHaveLength(17);
    expect((await s.get('/api/busdev?wilayah=W2').expect(200)).body).toHaveLength(23);
    const q = (await s.get('/api/busdev?search=ITDC').expect(200)).body;
    expect(q).toHaveLength(3);
    const pic = (await s.get('/api/busdev?pic=Iqbal').expect(200)).body;
    expect(pic.length).toBeGreaterThan(0);
    pic.forEach((p: any) => expect(p.pic).toMatch(/Iqbal/i));
    const lost = (await s.get('/api/busdev?status=KALAH').expect(200)).body;
    expect(lost.map((p: any) => p.namaProyek)).toEqual(['Pek Pos Security ITDC (Kalah)']);
  });

  it('IT-09 GET /api/busdev/:id → detail 10 tahapan + agenda berikutnya; 404 bila tidak ada', async () => {
    const list = (await request(app.getHttpServer()).get('/api/busdev?search=Adisumarmo')).body;
    const res = await request(app.getHttpServer()).get(`/api/busdev/${list[0].id}`).expect(200);
    expect(res.body.paguRaw).toBe('12,6M!2,1M');
    expect(res.body.nextAgenda).toEqual({ stage: 'AANWIJZING', label: 'Aanwijzing', date: '2026-11-30' });
    expect(res.body.milestones.map((m: any) => m.stage)).toEqual(['TERIMA_DATA_PROYEK', 'AANWIJZING', 'SUBMIT_PENAWARAN', 'LOA']);
    await request(app.getHttpServer()).get('/api/busdev/999999').expect(404);
    await request(app.getHttpServer()).get('/api/busdev/abc').expect(400);
  });

  it('IT-10 GET /api/rekap → total dihitung = total di sheet', async () => {
    const res = await request(app.getHttpServer()).get('/api/rekap').expect(200);
    expect(res.body.groups).toHaveLength(2);
    res.body.groups.forEach((g: any) => expect(g.totalMatches).toBe(true));
    const w2 = (await request(app.getHttpServer()).get('/api/rekap?wilayah=W2')).body.groups;
    expect(w2).toHaveLength(1);
    expect(w2[0].rows).toHaveLength(22);
  });

  it('IT-11 GET /api/partners filter tipe, pencarian, sumber + tautan WhatsApp', async () => {
    const s = request(app.getHttpServer());
    expect((await s.get('/api/partners?type=INVESTOR')).body).toHaveLength(35);
    expect((await s.get('/api/partners?type=JO')).body).toHaveLength(20);
    const y = (await s.get('/api/partners?type=INVESTOR&sumber=Yuwono')).body;
    expect(y).toHaveLength(13); // INV baris 19–31 bersumber Iqbal, Yuwono
    const benny = (await s.get('/api/partners?search=Benny')).body[0];
    expect(benny.whatsapp).toEqual(['6281210451321']);
    const loonars = (await s.get('/api/partners?search=Loonars')).body[0];
    expect(loonars.displayName).toBe('Loonars Group');
    const ahlan = (await s.get('/api/partners?type=JO&search=Ahlan')).body[0];
    expect(ahlan.inBoth).toBe(true);
  });

  it('IT-12 GET /api/partners/facets', async () => {
    const res = await request(app.getHttpServer()).get('/api/partners/facets').expect(200);
    expect(res.body.sumber[0]).toEqual({ name: 'Fauzie', total: 34 });
  });

  it('IT-13 GET /api/sync/status & /api/sync/logs', async () => {
    const st = (await request(app.getHttpServer()).get('/api/sync/status').expect(200)).body;
    expect(st.sheets).toHaveLength(6);
    st.sheets.forEach((s: any) => expect(s.lastStatus).toBe('SUCCESS'));
    const logs = (await request(app.getHttpServer()).get('/api/sync/logs').expect(200)).body;
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs[0].message).toMatch(/6\/6 sheet berhasil/);
  });

  it('IT-14 Google menolak akses (403) pada 1 workbook → PARTIAL, data lama tetap ada', async () => {
    gw.failWith['investor-sheet-id'] = Object.assign(new Error('The caller does not have permission'), { code: 403 });
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(res.body.status).toBe('PARTIAL');
    const inv = res.body.sources.find((s: any) => s.key === 'INV');
    expect(inv.status).toBe('FAILED');
    expect(inv.error).toMatch(/share ke email service account/);
    expect(await prisma.partner.count()).toBe(55); // data terakhir tidak terhapus
    delete gw.failWith['investor-sheet-id'];
  });

  it('IT-15 semua sumber gagal (404) → FAILED dengan pesan yang dapat ditindaklanjuti', async () => {
    gw.failWith['busdev-sheet-id'] = Object.assign(new Error('Requested entity was not found.'), { code: 404 });
    gw.failWith['investor-sheet-id'] = Object.assign(new Error('Requested entity was not found.'), { code: 404 });
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    expect(res.body.status).toBe('FAILED');
    expect(res.body.sources[0].error).toMatch(/GOOGLE_SHEET_\*_ID/);
    expect(await prisma.busdevProject.count()).toBe(40);
    gw.failWith = {};
  });

  it('IT-17 file Excel di Drive yang tidak bisa dibaca → pesan cara konversi ke Google Sheet', async () => {
    gw.failWith['investor-sheet-id'] = Object.assign(
      new Error('This operation is not supported for this document. The document must not be an Office file. Please use the Drive API to access this file.'),
      { code: 400 },
    );
    const res = await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(200);
    const inv = res.body.sources.find((s: any) => s.key === 'INV');
    expect(inv.error).toMatch(/Simpan sebagai Google Spreadsheet/);
    expect(await prisma.partner.count()).toBe(55);
    gw.failWith = {};
  });

  it('IT-16 sinkronisasi bersamaan ditolak (409) agar data tidak bentrok', async () => {
    gw.delayMs = 400;
    const first = request(app.getHttpServer()).post('/api/sync').set(TOKEN);
    const p1 = first.then((r) => r);
    await new Promise((r) => setTimeout(r, 100));
    await request(app.getHttpServer()).post('/api/sync').set(TOKEN).expect(409);
    expect((await p1).status).toBe(200);
    gw.delayMs = 0;
  });
});
