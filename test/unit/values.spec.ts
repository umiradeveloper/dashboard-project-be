import {
  dateToSerial,
  normalizePhones,
  parseDurasiBulan,
  parseIdNumber,
  parseMonthDate,
  parsePagu,
  parseStageDate,
  splitList,
  toWhatsApp,
} from '../../src/parsing/values';

const REF = new Date('2026-11-27T00:00:00Z');
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const serial = (y: number, m: number, d: number) => dateToSerial(new Date(Date.UTC(y, m - 1, d)));

describe('UT-01 parsePagu — konversi pagu teks bebas ke rupiah', () => {
  it.each([
    ['400 M', 400e9],
    ['1,4M', 1.4e9],
    ['2,1M', 2.1e9],
    ['11M', 11e9],
    ['250jt', 250e6],
    ['369 juta', 369e6],
    ['20 M', 20e9],
    ['48,5M', 48.5e9],
  ])('"%s" → %d', (input, expected) => {
    const p = parsePagu(input);
    expect(p.min).toBeCloseTo(expected, 0);
    expect(p.max).toBeCloseTo(expected, 0);
    expect(p.ambiguous).toBe(false);
  });

  it('rentang "250M|500M" → min 250 M, max 500 M (ambigu)', () => {
    expect(parsePagu('250M|500M')).toEqual({ min: 250e9, max: 500e9, ambiguous: true });
  });

  it('tulisan tidak baku "12,6M!2,1M" tetap terbaca sebagai rentang', () => {
    const p = parsePagu('12,6M!2,1M');
    expect(p.min).toBeCloseTo(2.1e9, 0);
    expect(p.max).toBeCloseTo(12.6e9, 0);
    expect(p.ambiguous).toBe(true);
  });

  it('"?" dan kosong → null', () => {
    expect(parsePagu('?')).toEqual({ min: null, max: null, ambiguous: false });
    expect(parsePagu(null)).toEqual({ min: null, max: null, ambiguous: false });
  });

  it('angka (dari sheet Rekap) dipakai apa adanya', () => {
    expect(parsePagu(150000000000).min).toBe(150000000000);
  });

  it('format ribuan Indonesia "1.500 M"', () => {
    expect(parseIdNumber('1.500')).toBe(1500);
    expect(parsePagu('1.500 M').min).toBe(1500e9);
  });
});

describe('UT-02 parseDurasiBulan', () => {
  it.each([
    ['2thn', 24],
    ['1thn', 12],
    ['6bln', 6],
    ['12 bln', 12],
    ['3 bln', 3],
    ['12bln', 12],
    ['?', null],
    [null, null],
  ])('"%s" → %s bulan', (i, e) => expect(parseDurasiBulan(i as any)).toBe(e));
});

describe('UT-03 parseStageDate — tanggal tahapan', () => {
  it('"28/11" (tanpa tahun) → 2026-11-28', () => expect(iso(parseStageDate('28/11', REF))).toBe('2026-11-28'));
  it('"30/11/2026" → 2026-11-30', () => expect(iso(parseStageDate('30/11/2026', REF))).toBe('2026-11-30'));
  it('"23/12" → 2026-12-23', () => expect(iso(parseStageDate('23/12', REF))).toBe('2026-12-23'));
  it('"5/1" di akhir November → 5 Jan tahun berikutnya', () => expect(iso(parseStageDate('5/1', REF))).toBe('2027-01-05'));
  it('serial 12-Mar-2026 (hasil salah locale "3/12") → 3 Des 2026', () =>
    expect(iso(parseStageDate(serial(2026, 3, 12), REF))).toBe('2026-12-03'));
  it('serial 11-Okt-2026 ("10/11") → 10 Nov 2026', () =>
    expect(iso(parseStageDate(serial(2026, 10, 11), REF))).toBe('2026-11-10'));
  it('serial 1-Mei-2026 ("5/1") → 5 Jan 2027', () =>
    expect(iso(parseStageDate(serial(2026, 5, 1), REF))).toBe('2027-01-05'));
  it('tanggal yang sudah benar tidak ditukar (5-Des-2026)', () =>
    expect(iso(parseStageDate(serial(2026, 12, 5), REF))).toBe('2026-12-05'));
  it('hari > 12 tidak mungkin tertukar (24-Nov-2026)', () =>
    expect(iso(parseStageDate(serial(2026, 11, 24), REF))).toBe('2026-11-24'));
  it('"ok", "submit", "?" → null (bukan tanggal)', () => {
    expect(parseStageDate('ok', REF)).toBeNull();
    expect(parseStageDate('submit', REF)).toBeNull();
    expect(parseStageDate('?', REF)).toBeNull();
  });
  it('tanggal tidak valid "31/02/2026" → null', () => expect(parseStageDate('31/02/2026', REF)).toBeNull());
});

describe('UT-04 parseMonthDate — Project start (bulan mulai, tidak ditukar)', () => {
  it('serial 1-Des-2026 tetap 2026-12-01', () => expect(iso(parseMonthDate(serial(2026, 12, 1)))).toBe('2026-12-01'));
  it('"Jan 2027" → 2027-01-01', () => expect(iso(parseMonthDate('Jan 2027'))).toBe('2027-01-01'));
  it('"Desember 2026" → 2026-12-01', () => expect(iso(parseMonthDate('Desember 2026'))).toBe('2026-12-01'));
  it('"?" → null', () => expect(parseMonthDate('?')).toBeNull());
});

describe('UT-05 splitList — PIC & Sumber', () => {
  it('pisah koma', () => expect(splitList("Mu'ad, Nur")).toEqual(["Mu'ad", 'Nur']));
  it('pisah tanpa spasi', () => expect(splitList('Fauzie,Lkdn')).toEqual(['Fauzie', 'Lkdn']));
  it('pisah "dan"', () => expect(splitList('Fauzi dan Ardi ')).toEqual(['Fauzi', 'Ardi']));
  it('huruf kapital awal', () => expect(splitList('efendi, Fauzie')).toEqual(['Efendi', 'Fauzie']));
  it('"?" → []', () => expect(splitList('?')).toEqual([]));
});

describe('UT-06 normalizePhones & WhatsApp', () => {
  it('teks dengan 0 di depan dipertahankan', () => expect(normalizePhones('081210451321')).toEqual(['081210451321']));
  it('angka tanpa 0 (efek Google Sheets) → ditambah 0', () => expect(normalizePhones(81210451321)).toEqual(['081210451321']));
  it('beberapa nomor dipisah ";"', () =>
    expect(normalizePhones('085217178829 ; 087882787025')).toEqual(['085217178829', '087882787025']));
  it('nomor kantor "(0274) 871163" dipertahankan', () => expect(normalizePhones('(0274) 871163')).toEqual(['(0274) 871163']));
  it('"?" → []', () => expect(normalizePhones('?')).toEqual([]));
  it('tautan WA hanya untuk nomor seluler', () => {
    expect(toWhatsApp('081210451321')).toBe('6281210451321');
    expect(toWhatsApp('(0274) 871163')).toBeNull();
  });
});
