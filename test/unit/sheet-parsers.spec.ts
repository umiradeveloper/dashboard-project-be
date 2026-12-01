import * as path from 'path';
import { parseBusdevSheet, parsePartnerSheet, parseRekapSheet, Grid } from '../../src/parsing/sheet-parsers';
import { XlsxSheetsGateway } from '../../src/sheets/xlsx.gateway';

const FIX = path.join(__dirname, '..', 'fixtures');
const REF = new Date('2026-11-27T00:00:00Z');
let busdev: Record<string, Grid>;
let investor: Record<string, Grid>;

beforeAll(async () => {
  const gw = new XlsxSheetsGateway(FIX);
  busdev = await gw.readSheets('Monitoring_Busdev.xlsx', ['BD1', 'BD2', 'Rekap Busdev 1', 'Rekap Busdev 2']);
  investor = await gw.readSheets('Monitoring_Investor.xlsx', ['INV', 'JO']);
});

describe('UT-07 Sheet BD1 / BD2', () => {
  it('BD1 terbaca 17 proyek, BD2 23 proyek (sesuai Excel)', () => {
    expect(parseBusdevSheet(busdev.BD1, REF).projects).toHaveLength(17);
    expect(parseBusdevSheet(busdev.BD2, REF).projects).toHaveLength(23);
  });

  it('judul BD2 terbaca dari baris 1', () => {
    expect(parseBusdevSheet(busdev.BD2, REF).title).toBe('MONITORING TIM BUSINESS DEVELOPMENT & TENDER, Wilayah 2');
  });

  it('10 kolom tahapan terpetakan tanpa peringatan kolom hilang', () => {
    const w = parseBusdevSheet(busdev.BD1, REF).warnings;
    expect(w.filter((x) => x.includes('tidak ditemukan'))).toHaveLength(0);
  });

  it('proyek Adisumarmo: pagu, durasi, PIC, tahapan & agenda', () => {
    const p = parseBusdevSheet(busdev.BD1, REF).projects.find((x) => x.namaProyek.includes('Adisumarmo'))!;
    expect(p.no).toBe(3);
    expect(p.lokasi).toBe('Solo');
    expect(p.durasiBulan).toBe(24);
    expect(p.picList).toEqual(['eProc', 'Nur']);
    const byStage = Object.fromEntries(p.milestones.map((m) => [m.stage, m]));
    expect(byStage.TERIMA_DATA_PROYEK.status).toBe('DONE');
    expect(byStage.AANWIJZING.date?.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(byStage.SUBMIT_PENAWARAN.date?.toISOString().slice(0, 10)).toBe('2026-12-03');
    expect(byStage.LOA.status).toBe('SCHEDULED');
    expect(p.currentStage).toBe('TERIMA_DATA_PROYEK');
  });

  it('proyek berlabel "(Kalah)" berstatus KALAH', () => {
    const p = parseBusdevSheet(busdev.BD1, REF).projects.find((x) => x.namaProyek.includes('Kalah'))!;
    expect(p.status).toBe('KALAH');
  });

  it('isian "?" menjadi UNKNOWN dan tidak dihitung sebagai progres', () => {
    const p = parseBusdevSheet(busdev.BD1, REF).projects.find((x) => x.namaProyek.startsWith('Gedung Parkir'))!;
    const nego = p.milestones.find((m) => m.stage === 'KLARIFIKASI_NEGO')!;
    expect(nego.status).toBe('UNKNOWN');
    expect(p.currentStage).toBe('SUBMIT_PENAWARAN');
  });

  it('Project start BD2 (bulan) tidak ditukar: RSUD Bandung → 2027-02-01', () => {
    const p = parseBusdevSheet(busdev.BD2, REF).projects.find((x) => x.namaProyek.startsWith('RSUD'))!;
    expect(p.projectStart?.toISOString().slice(0, 10)).toBe('2027-02-01');
  });

  it('tahan perubahan urutan kolom (header dicari berdasarkan nama)', () => {
    const grid: Grid = [
      [null, 'MONITORING UJI'],
      ['No', 'Lokasi', 'Proyek', 'PIC', 'Pagu', 'Durasi', 'Project start', 'Tanggal'],
      [null, null, null, null, null, null, null, 'LOA', 'Meet up 1'],
      [1, 'Bali', 'Proyek X', 'Ana, Budi', '5 M', '3bln', '?', '20/11', '10/11'],
    ];
    const r = parseBusdevSheet(grid, REF);
    expect(r.projects[0].namaProyek).toBe('Proyek X');
    expect(r.projects[0].lokasi).toBe('Bali');
    expect(r.projects[0].paguMin).toBe(5e9);
    expect(r.projects[0].currentStage).toBe('LOA');
  });

  it('error jelas bila header "No" tidak ada', () => {
    expect(() => parseBusdevSheet([['Judul'], ['a', 'b']], REF)).toThrow(/header/i);
  });
});

describe('UT-08 Sheet Rekap Busdev', () => {
  it('Rekap 1: 16 baris, total = 692.819.000.000 (sama dengan baris Total di sheet)', () => {
    const r = parseRekapSheet(busdev['Rekap Busdev 1']);
    expect(r.rows).toHaveLength(16);
    expect(r.sheetTotal).toBe(692819000000);
    expect(r.computedTotal).toBe(692819000000);
    expect(r.warnings).toHaveLength(0);
  });

  it('Rekap 2: 22 baris, total = 2.707.900.000.000', () => {
    const r = parseRekapSheet(busdev['Rekap Busdev 2']);
    expect(r.rows).toHaveLength(22);
    expect(r.sheetTotal).toBe(2707900000000);
    expect(r.computedTotal).toBe(2707900000000);
  });

  it('kolom keterangan tanpa header (E) dan catatan kolom H ikut terbaca', () => {
    const r = parseRekapSheet(busdev['Rekap Busdev 2']);
    const saronde = r.rows.find((x) => x.namaProyek.includes('Saronde'))!;
    expect(saronde.keterangan).toMatch(/Perlu Bertemu/);
    expect(saronde.catatan).toBe('ditambahkan 30/11/2026');
    expect(r.rows.filter((x) => /Perlu Bertemu/.test(x.keterangan || ''))).toHaveLength(8);
  });

  it('memberi peringatan bila total sheet tidak cocok', () => {
    const grid: Grid = [
      ['Rekap'], [], ['No', 'Nama Proyek', 'Lokasi', 'Pagu'], [],
      [1, 'A', 'X', 100000000], ['Total', null, null, 999],
    ];
    expect(parseRekapSheet(grid).warnings[0]).toMatch(/berbeda/);
  });
});

describe('UT-09 Sheet INV / JO', () => {
  it('INV 35 kontak, JO 20 kontak', () => {
    expect(parsePartnerSheet(investor.INV).rows).toHaveLength(35);
    expect(parsePartnerSheet(investor.JO).rows).toHaveLength(20);
  });

  it('baris tanpa nama investor tetap tersimpan dengan perusahaan', () => {
    const r = parsePartnerSheet(investor.INV).rows.find((x) => x.perusahaan === 'Loonars Group')!;
    expect(r.nama).toBeNull();
    expect(r.jabatan).toBe('Mediator');
    expect(r.sumberList).toEqual(['Iqbal', 'Yuwono']);
  });

  it('email, keterangan dan multi-telepon terbaca', () => {
    const rows = parsePartnerSheet(investor.INV).rows;
    expect(rows.find((x) => x.nama === 'Dae Divina')!.email).toBe('divina@hali-mt.com');
    expect(rows.find((x) => x.nama === 'Rozalina')!.keterangan).toBe('Investor khusus Arab Saudi');
    expect(rows.find((x) => x.nama === 'Sami Santosa')!.teleponList).toHaveLength(2);
  });

  it('JO baris terakhir tanpa telepon tetap valid', () => {
    const last = parsePartnerSheet(investor.JO).rows.at(-1)!;
    expect(last.nama).toBe('Zembar Barokah');
    expect(last.teleponList).toEqual([]);
  });
});
