/**
 * Normalisasi nilai sel dari Google Sheets / Excel.
 * Data asli diketik bebas oleh tim (contoh: "400 M", "250jt", "2thn", "28/11", "ok", "?"),
 * sehingga setiap nilai disimpan mentah (raw) + hasil parsing terstruktur.
 */
export type CellValue = string | number | boolean | null | undefined;

const DAY_MS = 86_400_000;
/** Epoch serial date Google Sheets / Excel (1899-12-30) */
const SERIAL_EPOCH = Date.UTC(1899, 11, 30);

export function cellText(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

export function isUnknown(v: CellValue): boolean {
  const s = cellText(v);
  return s !== null && /^\?+$/.test(s);
}

export function serialToDate(serial: number): Date {
  return new Date(SERIAL_EPOCH + Math.round(serial * DAY_MS));
}

export function dateToSerial(d: Date): number {
  const utc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((utc - SERIAL_EPOCH) / DAY_MS);
}

export function toISODate(d: Date | null | undefined): string | null {
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

function utcDate(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // contoh: 31/02
  return dt;
}

function closest(cands: Date[], ref: Date): Date | null {
  let best: Date | null = null;
  let bestDiff = Infinity;
  for (const c of cands) {
    const diff = Math.abs(c.getTime() - ref.getTime());
    if (diff < bestDiff) {
      best = c;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Parsing tanggal tahapan (Meet up, Submit Penawaran, LOA, dst).
 *
 * Temuan pada file sumber: sebagian tanggal diketik "dd/mm" lalu tersimpan oleh
 * spreadsheet ber-locale US sebagai mm/dd (contoh "3/12" → 12 Maret, padahal 3 Desember).
 * Karena itu untuk tanggal tahapan dipakai heuristik: dari semua tafsiran yang mungkin
 * (hari/bulan tertukar, tahun −1/0/+1) dipilih yang PALING DEKAT dengan tanggal acuan
 * laporan. Nilai mentah tetap disimpan agar bisa diaudit.
 */
export function parseStageDate(v: CellValue, ref: Date): Date | null {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  const refYear = ref.getUTCFullYear();

  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null; // bukan serial tanggal yang wajar
    const d = serialToDate(v);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const cands: Date[] = [d];
    if (day <= 12 && day !== m) {
      for (const yy of [y - 1, y, y + 1]) {
        const swapped = utcDate(yy, day, m);
        if (swapped) cands.push(swapped);
      }
    }
    return closest(cands, ref);
  }

  const s = cellText(v);
  if (!s) return null;
  // dd/mm/yyyy, dd-mm-yyyy, dd.mm.yy
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return utcDate(y, Number(m[2]), Number(m[1]));
  }
  // dd/mm (tanpa tahun) → tahun terdekat dengan tanggal acuan
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})$/);
  if (m) {
    const cands = [refYear - 1, refYear, refYear + 1]
      .map((yy) => utcDate(yy, Number(m![2]), Number(m![1])))
      .filter((x): x is Date => !!x);
    return closest(cands, ref);
  }
  // yyyy-mm-dd
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return utcDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

const BULAN: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8,
  sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12,
};

/** Project start berisi bulan mulai (contoh: 1 Des 2026) — tidak ditukar. */
export function parseMonthDate(v: CellValue): Date | null {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    return serialToDate(v);
  }
  const s = cellText(v);
  if (!s) return null;
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (m) return utcDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = s.match(/^([a-zA-Z]{3})[a-zA-Z]*[\s\-]+(\d{4})$/);
  if (m && BULAN[m[1].toLowerCase()]) return utcDate(Number(m[2]), BULAN[m[1].toLowerCase()], 1);
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return utcDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

/** "12,6" → 12.6 ; "1.500" → 1500 ; "2.5" → 2.5 */
export function parseIdNumber(s: string): number | null {
  let t = s.trim();
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const UNIT: Array<[RegExp, number]> = [
  [/^(t|triliun|tn)$/i, 1e12],
  [/^(m|miliar|milyar|mlr|b)$/i, 1e9],
  [/^(jt|juta|j)$/i, 1e6],
  [/^(rb|ribu|k)$/i, 1e3],
];

function parseMoneyToken(tok: string): number | null {
  const m = tok.trim().match(/^([\d.,]+)\s*([a-zA-Z]*)$/);
  if (!m) return null;
  const n = parseIdNumber(m[1]);
  if (n === null) return null;
  if (!m[2]) return n >= 1e5 ? n : null; // angka polos tanpa satuan hanya diterima bila sudah rupiah penuh
  const unit = UNIT.find(([re]) => re.test(m[2]));
  return unit ? n * unit[1] : null;
}

export interface Pagu {
  min: number | null;
  max: number | null;
  ambiguous: boolean;
}

/**
 * Pagu bisa berupa angka (Rekap), teks "400 M", "250jt", "369 juta",
 * rentang "250M|500M", atau tulisan tidak baku "12,6M!2,1M".
 */
export function parsePagu(v: CellValue): Pagu {
  if (typeof v === 'number') return { min: v, max: v, ambiguous: false };
  const s = cellText(v);
  if (!s || isUnknown(s)) return { min: null, max: null, ambiguous: false };
  const tokens = s.split(/\s*[|!\/;~]\s*|\s+-\s+|\s+s\.?d\.?\s+/i).filter(Boolean);
  const values = tokens.map(parseMoneyToken).filter((x): x is number => x !== null);
  if (values.length === 0) return { min: null, max: null, ambiguous: true };
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    ambiguous: values.length !== tokens.length || values.length > 1,
  };
}

/** "2thn" → 24 ; "6bln" → 6 ; "12 bln" → 12 ; "1thn" → 12 */
export function parseDurasiBulan(v: CellValue): number | null {
  if (typeof v === 'number') return v;
  const s = cellText(v);
  if (!s) return null;
  const m = s.match(/^([\d.,]+)\s*(thn|tahun|th|yr|bln|bulan|bl|mgg|minggu|hr|hari)?\.?$/i);
  if (!m) return null;
  const n = parseIdNumber(m[1]);
  if (n === null) return null;
  const u = (m[2] || 'bln').toLowerCase();
  if (u.startsWith('t') || u === 'yr') return Math.round(n * 12);
  if (u.startsWith('b')) return Math.round(n);
  if (u.startsWith('m')) return Math.max(1, Math.round(n / 4));
  return Math.max(1, Math.round(n / 30));
}

/** "Mu'ad, Nur" / "Fauzi dan Ardi" / "Fauzie,Lkdn" → daftar nama */
export function splitList(v: CellValue): string[] {
  const s = cellText(v);
  if (!s || isUnknown(s)) return [];
  return s
    .split(/\s*,\s*|\s*;\s*|\s+dan\s+|\s*&\s*|\s*\/\s*/i)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => (x.toLowerCase() === 'eproc' ? 'eProc' : x.charAt(0).toUpperCase() + x.slice(1)));
}

/**
 * Nomor telepon: Google Sheets dapat membuang angka 0 di depan bila sel bertipe angka.
 * Fungsi ini mengembalikan daftar nomor ter-normalisasi.
 */
export function normalizePhones(v: CellValue): string[] {
  if (v === null || v === undefined) return [];
  if (typeof v === 'number') {
    const s = String(Math.trunc(v));
    return [s.startsWith('8') ? `0${s}` : s];
  }
  const s = cellText(v);
  if (!s || isUnknown(s)) return [];
  return s
    .split(/\s*[;,\/]\s*/)
    .map((p) => p.trim())
    .filter((p) => /\d{5,}/.test(p.replace(/\D/g, '')))
    .map((p) => {
      const digits = p.replace(/[^\d()+\s-]/g, '').trim();
      return /^8\d{7,}$/.test(digits) ? `0${digits}` : digits;
    });
}

/** 0812xxxx → 62812xxxx (untuk tautan WhatsApp). Hanya nomor seluler. */
export function toWhatsApp(phone: string): string | null {
  const d = phone.replace(/\D/g, '');
  if (d.startsWith('08')) return `62${d.slice(1)}`;
  if (d.startsWith('628')) return d;
  return null;
}

export function normalizeHeader(v: CellValue): string {
  return (cellText(v) || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const BULAN_PANJANG: Record<string, number> = {
  januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6, juli: 7, agustus: 8,
  september: 9, oktober: 10, november: 11, desember: 12,
};

/** "REKAPITULASI PROYEK UPDATE 11 DESEMBER 2026" → 2026-12-11 (juga "11 Des 2026", "11/12/2026"). */
export function parseUpdateDate(title: string | null | undefined): Date | null {
  if (!title) return null;
  const m = title.match(/(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})/);
  if (m) {
    const word = m[2].toLowerCase();
    const month = BULAN_PANJANG[word] ?? BULAN[word.slice(0, 3)];
    if (month) return utcDate(Number(m[3]), month, Number(m[1]));
  }
  const d = title.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  return d ? utcDate(Number(d[3]), Number(d[2]), Number(d[1])) : null;
}
