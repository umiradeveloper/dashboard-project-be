import * as path from 'path';
import { Grid, parseBusdevSheet, parseContact, parseRecapSheet, parseRekapSheet } from '../../src/parsing/sheet-parsers';
import { parseUpdateDate } from '../../src/parsing/values';
import { XlsxSheetsGateway } from '../../src/sheets/xlsx.gateway';

/** File "Monitoring_Busdev_Update" versi rekapitulasi 11 Desember 2026 */
const FILE = 'Monitoring_Busdev_20261211.xlsx';
const REF = new Date('2026-11-27T00:00:00Z');
let g: Record<string, Grid>;

beforeAll(async () => {
  g = await new XlsxSheetsGateway(path.join(__dirname, '..', 'fixtures')).readSheets(FILE, [
    'REKAPITULASI PROYEK', 'BD1', 'BD2', 'Rekap Busdev 1', 'Rekap Busdev 2',
  ]);
});

describe('UT-15 Sheet REKAPITULASI PROYEK', () => {
  it('judul, tanggal update dan persentase modal awal terbaca', () => {
    const r = parseRecapSheet(g['REKAPITULASI PROYEK']);
    expect(r.title).toBe('REKAPITULASI PROYEK UPDATE 11 DESEMBER 2026');
    expect(r.asOf?.toISOString().slice(0, 10)).toBe('2026-12-11');
    expect(r.modalPct).toBe(30);
  });

  it('20 proyek: 8 Wilayah 1, 12 Wilayah 2; baris judul/subtotal/total tidak ikut', () => {
    const r = parseRecapSheet(g['REKAPITULASI PROYEK']);
    expect(r.rows).toHaveLength(20);
    expect(r.rows.filter((x) => x.wilayah === 'W1')).toHaveLength(8);
    expect(r.rows.filter((x) => x.wilayah === 'W2')).toHaveLength(12);
    expect(r.rows.some((x) => /wilayah|total/i.test(x.namaProyek))).toBe(false);
  });

  it('subtotal & TOTAL dihitung ulang = angka di sheet', () => {
    const r = parseRecapSheet(g['REKAPITULASI PROYEK']);
    expect(r.sheetSubtotals.W1).toEqual({ nilai: 65659973835, modal: 19697992151 });
    expect(r.computedSubtotals.W1.nilai).toBe(65659973835);
    expect(r.computedSubtotals.W2.nilai).toBe(376381655744);
    expect(r.computedTotal.nilai).toBe(r.sheetTotal!.nilai);
    expect(Math.abs(r.computedTotal.modal - r.sheetTotal!.modal!)).toBeLessThan(1);
    expect(r.warnings.filter((w) => /berbeda/.test(w))).toHaveLength(0);
  });

  it('catatan data: No 19 ganda & 3 proyek tanpa nilai (modal awal tidak dihitung 0)', () => {
    const r = parseRecapSheet(g['REKAPITULASI PROYEK']);
    expect(r.warnings).toContain('No 19 dipakai 2 kali: Interkoneksi 20 KV dengan sistem kelistrikan PIM & Hotel Gadjah Mada Ponorogo');
    expect(r.warnings.find((w) => w.startsWith('3 proyek belum ada nilai'))).toBeDefined();
    const mep = r.rows.find((x) => x.namaProyek === 'MEP Andalusia Bali')!;
    expect(mep).toMatchObject({ nilai: null, modalAwal: null, owner: null, lokasi: null });
  });

  it('kontak "Nama;Jabatan;HP" dipecah; telepon internasional & tanpa telepon', () => {
    const r = parseRecapSheet(g['REKAPITULASI PROYEK']);
    const ugm = r.rows.find((x) => x.namaProyek.startsWith('RSA UGM'))!;
    expect(ugm).toMatchObject({ owner: 'UGM-Sasmito', lokasi: 'Yogya', nilai: 90e9, modalAwal: 27e9 });
    expect(ugm).toMatchObject({ kontakNama: 'Bpk. Anugrah', kontakJabatan: 'SE', kontakTelepon: '081233990850' });
    expect(r.rows.find((x) => x.namaProyek === 'Struktur Gudang')!.kontakTelepon).toBe('+862082989388');
    expect(r.rows.find((x) => x.namaProyek === 'Rumah Sakit Padang')).toMatchObject({ kontakNama: 'Elia Munawari', kontakJabatan: 'PPK', kontakTelepon: null });
  });

  it('format Google Sheets (sel gabungan hanya di sel pertama) memberi hasil sama', () => {
    const grid = g['REKAPITULASI PROYEK'].map((row) =>
      row.map((v, j) => (j > 0 && typeof v === 'string' && /^wilayah \d$|^REKAPITULASI/i.test(v) ? null : v)),
    );
    const r = parseRecapSheet(grid);
    expect(r.rows).toHaveLength(20);
    expect(r.rows.filter((x) => x.wilayah === 'W2')).toHaveLength(12);
  });

  it('kolom dicari dari judulnya; modal awal dihitung dari % bila sel kosong', () => {
    const grid: Grid = [
      ['REKAPITULASI PROYEK UPDATE 2 JANUARI 2027'], [],
      ['No', 'Nama Proyek', 'Nilai Proyek', 'Lokasi', 'Modal Awal Proyek (25%)'],
      ['Wilayah 2'],
      [1, 'Proyek A', 8e9, 'Bali', null],
      [null, 'Subtotal Wilayah 2', 8e9, null, 2e9],
    ];
    const r = parseRecapSheet(grid);
    expect(r.asOf?.toISOString().slice(0, 10)).toBe('2027-01-02');
    expect(r.rows[0]).toMatchObject({ wilayah: 'W2', namaProyek: 'Proyek A', lokasi: 'Bali', nilai: 8e9, modalAwal: 2e9 });
    expect(r.warnings).toHaveLength(0);
  });

  it('subtotal yang tidak cocok diberi peringatan', () => {
    const grid: Grid = [['No', 'Nama Proyek', 'Nilai Proyek'], ['Wilayah 1'], [1, 'A', 5e9], [null, 'Subtotal Wilayah 1', 9e9]];
    expect(parseRecapSheet(grid).warnings).toContain('Subtotal Wilayah 1 di sheet berbeda dengan jumlah barisnya');
  });
});

describe('UT-16 Kontak & tanggal update', () => {
  it.each([
    ['Ibu Rahma;Quanta QS; 082314346065', { nama: 'Ibu Rahma', jabatan: 'Quanta QS', telepon: '082314346065' }],
    ['Bpk Made ; Direktur ; 082120415977', { nama: 'Bpk Made', jabatan: 'Direktur', telepon: '082120415977' }],
    ['Elia Munawari;PPK', { nama: 'Elia Munawari', jabatan: 'PPK', telepon: null }],
    ['081312972510', { nama: null, jabatan: null, telepon: '081312972510' }],
    [null, { nama: null, jabatan: null, telepon: null }],
  ])('%s', (input, out) => expect(parseContact(input as any)).toEqual(out));

  it.each([
    ['REKAPITULASI PROYEK UPDATE 11 DESEMBER 2026', '2026-12-11'],
    ['Update 3 Jan 2027', '2027-01-03'],
    ['Rekap per 05/02/2027', '2027-02-05'],
    ['Rekapitulasi proyek', null],
  ])('"%s" → %s', (t, iso) => expect(parseUpdateDate(t)?.toISOString().slice(0, 10) ?? null).toBe(iso));
});

describe('UT-17 Status WIP & LOST di kolom tahapan (file 11 Des)', () => {
  it('"WIP" = sedang berjalan, tidak dihitung selesai', () => {
    const p = parseBusdevSheet(g.BD1, REF).projects.find((x) => x.namaProyek === 'Gedung Parkir Pasar Lama')!;
    expect(p.milestones.find((m) => m.stage === 'KLARIFIKASI_NEGO')!.status).toBe('IN_PROGRESS');
    expect(p.currentStage).toBe('SUBMIT_PENAWARAN');
    expect(p.status).toBe('AKTIF');
  });

  it('"LOST" = gugur di tahap itu → proyek berstatus KALAH', () => {
    const p = parseBusdevSheet(g.BD1, REF).projects.find((x) => x.namaProyek.startsWith('Pek Pos Security ITDC'))!;
    expect(p.milestones.find((m) => m.stage === 'KLARIFIKASI_NEGO')!.status).toBe('LOST');
    expect(p.status).toBe('KALAH');
    const grid: Grid = [['No', 'Proyek', 'Tanggal'], [null, null, 'Meet up 1', 'Submit LOI'], [1, 'X', '10/11', 'lost']];
    expect(parseBusdevSheet(grid, REF).projects[0].status).toBe('KALAH');
  });

  it('"KAK" di Terima Data Proyek = sudah', () => {
    const p = parseBusdevSheet(g.BD2, REF).projects.find((x) => x.namaProyek.startsWith('Rumah Sakit Padang'))!;
    expect(p.milestones.find((m) => m.stage === 'TERIMA_DATA_PROYEK')).toMatchObject({ status: 'DONE', rawValue: 'KAK' });
  });

  it('pagu tanpa satuan ("464,6") tidak ditebak, diberi peringatan', () => {
    const r = parseBusdevSheet(g.BD1, REF);
    const p = r.projects.find((x) => x.namaProyek.includes('Adisumarmo'))!;
    expect(p).toMatchObject({ paguRaw: '464,6', paguMin: null, paguMax: null });
    expect(r.warnings).toContain('Baris 6 (Perbaikan Fasilitas Sisi darat & udara Adisumarmo): pagu "464,6" tanpa satuan (M/jt) — tidak dihitung');
  });

  it('BD1 17 & BD2 27 proyek; Rekap 1 & 2 dengan kolom Status, total cocok', () => {
    expect(parseBusdevSheet(g.BD1, REF).projects).toHaveLength(17);
    expect(parseBusdevSheet(g.BD2, REF).projects).toHaveLength(27);
    const r1 = parseRekapSheet(g['Rekap Busdev 1']);
    const r2 = parseRekapSheet(g['Rekap Busdev 2']);
    expect([r1.rows.length, r1.sheetTotal, r1.computedTotal]).toEqual([17, 929183600000, 929183600000]);
    expect([r2.rows.length, r2.sheetTotal, r2.computedTotal]).toEqual([27, 2778100000000, 2778100000000]);
    expect(r1.rows.find((x) => x.namaProyek.includes('Adisumarmo'))!.keterangan).toBe('Missed Submission Deadline');
  });

  it('tab yang tidak ada di file xlsx tidak dikembalikan (bukan error)', async () => {
    const res = await new XlsxSheetsGateway(path.join(__dirname, '..', 'fixtures')).readSheets('Monitoring_Busdev.xlsx', ['BD1', 'REKAPITULASI PROYEK']);
    expect(Object.keys(res)).toEqual(['BD1']);
  });

  it('tab tersembunyi di Excel (hidden) terdeteksi; file lama semua tab terlihat', async () => {
    const gw = new XlsxSheetsGateway(path.join(__dirname, '..', 'fixtures'));
    await gw.readSheets(FILE, ['BD1']);
    expect(gw.hiddenSheets(FILE)).toEqual(['BD1', 'BD2', 'Rekap Busdev 1', 'Rekap Busdev 2']);
    await gw.readSheets('Monitoring_Busdev.xlsx', ['BD1']);
    expect(gw.hiddenSheets('Monitoring_Busdev.xlsx')).toEqual([]);
  });
});
