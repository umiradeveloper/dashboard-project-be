import {
  CellValue,
  cellText,
  isUnknown,
  normalizeHeader,
  normalizePhones,
  parseDurasiBulan,
  parseMonthDate,
  parsePagu,
  parseStageDate,
  splitList,
} from './values';

export type Grid = CellValue[][];

export const STAGES = [
  { key: 'MEET_UP_1', label: 'Meet up 1', short: 'Meet up', aliases: ['meet up 1', 'meet up', 'meetup 1'] },
  { key: 'TERIMA_DATA_PROYEK', label: 'Terima Data Proyek', short: 'Data', aliases: ['terima data proyek', 'terima data'] },
  { key: 'SUBMIT_LOI', label: 'Submit LOI', short: 'LOI', aliases: ['submit loi', 'loi'] },
  { key: 'AANWIJZING', label: 'Aanwijzing', short: 'Aanwijzing', aliases: ['aanwijzing', 'anwijzing'] },
  { key: 'SUBMIT_PENAWARAN', label: 'Submit Penawaran', short: 'Penawaran', aliases: ['submit penawaran', 'penawaran'] },
  { key: 'KLARIFIKASI_NEGO', label: 'Klarifikasi & Nego', short: 'Nego', aliases: ['klarifikasi nego', 'klarifikasi', 'nego'] },
  { key: 'LOA', label: 'LOA', short: 'LOA', aliases: ['loa'] },
  { key: 'KONTRAK', label: 'Kontrak', short: 'Kontrak', aliases: ['kontrak'] },
  { key: 'INVOICE_DP', label: 'Invoice DP', short: 'Invoice', aliases: ['invoice dp', 'invoice'] },
  { key: 'CAIR_DP', label: 'Cair DP', short: 'Cair DP', aliases: ['cair dp'] },
] as const;

export type StageKeyT = (typeof STAGES)[number]['key'];
export type MilestoneStatusT = 'DONE' | 'SCHEDULED' | 'UNKNOWN';

export interface ParsedMilestone {
  stage: StageKeyT;
  order: number;
  rawValue: string;
  date: Date | null;
  status: MilestoneStatusT;
}

export interface ParsedBusdevProject {
  rowNumber: number;
  no: number | null;
  namaProyek: string;
  lokasi: string | null;
  paguRaw: string | null;
  paguMin: number | null;
  paguMax: number | null;
  durasiRaw: string | null;
  durasiBulan: number | null;
  projectStartRaw: string | null;
  projectStart: Date | null;
  pic: string | null;
  picList: string[];
  status: 'AKTIF' | 'KALAH';
  stageIndex: number;
  currentStage: StageKeyT | null;
  milestones: ParsedMilestone[];
}

export interface ParsedBusdevSheet {
  title: string | null;
  projects: ParsedBusdevProject[];
  warnings: string[];
}

export interface ParsedRekapRow {
  rowNumber: number;
  no: number | null;
  namaProyek: string;
  lokasi: string | null;
  pagu: number | null;
  keterangan: string | null;
  catatan: string | null;
}

export interface ParsedRekapSheet {
  title: string | null;
  rows: ParsedRekapRow[];
  sheetTotal: number | null;
  computedTotal: number;
  warnings: string[];
}

export interface ParsedPartner {
  rowNumber: number;
  no: number | null;
  nama: string | null;
  jabatan: string | null;
  perusahaan: string | null;
  alamat: string | null;
  telepon: string | null;
  teleponList: string[];
  email: string | null;
  bidangUsaha: string | null;
  sumber: string | null;
  sumberList: string[];
  keterangan: string | null;
}

export interface ParsedPartnerSheet {
  title: string | null;
  rows: ParsedPartner[];
  warnings: string[];
}

const at = (grid: Grid, r: number, c: number): CellValue => (grid[r] ? grid[r][c] : null);

function rowNo(v: CellValue): number | null {
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  const s = cellText(v);
  return s && /^\d+$/.test(s) ? Number(s) : null;
}

/** Teks yang "bukan kosong & bukan ?" — dipakai untuk kolom deskriptif. */
function textOrNull(v: CellValue): string | null {
  const s = cellText(v);
  if (!s || isUnknown(s)) return null;
  return s;
}

/** Cari baris header (kolom A = "No"). */
export function findHeaderRow(grid: Grid): number {
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    if (normalizeHeader(at(grid, r, 0)) === 'no') return r;
  }
  throw new Error('Baris header (kolom A = "No") tidak ditemukan');
}

/** Judul sheet: sel teks pertama di atas header (bila ada). */
function findTitle(grid: Grid, headerRow: number): string | null {
  for (let r = 0; r < headerRow; r++) {
    for (const v of grid[r] || []) {
      const s = cellText(v);
      if (s) return s;
    }
  }
  return null;
}

/** Peta header → indeks kolom; header 2 baris (merge) digabung. */
function headerMap(grid: Grid, headerRow: number, rows = 2): Map<string, number> {
  const map = new Map<string, number>();
  for (let rr = headerRow; rr < headerRow + rows; rr++) {
    (grid[rr] || []).forEach((v, c) => {
      const h = normalizeHeader(v);
      if (h && !map.has(h)) map.set(h, c);
    });
  }
  return map;
}

function col(map: Map<string, number>, ...names: string[]): number | null {
  for (const n of names) {
    const c = map.get(n);
    if (c !== undefined) return c;
  }
  return null;
}

function firstDataRow(grid: Grid, headerRow: number): number {
  let r = headerRow + 1;
  while (r < grid.length && rowNo(at(grid, r, 0)) === null && !cellText(at(grid, r, 1))) r++;
  // lewati sub-header (baris ke-2 header) bila kolom A kosong
  while (r < grid.length && rowNo(at(grid, r, 0)) === null && r <= headerRow + 2) r++;
  return r;
}

// ─────────────────────────────────────────────────────────────
// BD1 / BD2
// ─────────────────────────────────────────────────────────────
export function parseBusdevSheet(grid: Grid, ref: Date): ParsedBusdevSheet {
  const warnings: string[] = [];
  const h = findHeaderRow(grid);
  const map = headerMap(grid, h);
  const cNama = col(map, 'nama proyek', 'proyek', 'nama');
  const cLokasi = col(map, 'lokasi');
  const cPagu = col(map, 'pagu');
  const cDurasi = col(map, 'durasi');
  const cStart = col(map, 'project start', 'mulai proyek', 'start');
  const cPic = col(map, 'pic');
  if (cNama === null) throw new Error('Kolom "Nama Proyek"/"Proyek" tidak ditemukan');

  const stageCols = STAGES.map((s, i) => {
    const c = col(map, ...s.aliases);
    if (c === null) warnings.push(`Kolom tahapan "${s.label}" tidak ditemukan`);
    return { ...s, order: i + 1, col: c };
  });

  const projects: ParsedBusdevProject[] = [];
  for (let r = firstDataRow(grid, h); r < grid.length; r++) {
    const no = rowNo(at(grid, r, 0));
    const nama = cellText(at(grid, r, cNama));
    if (no === null && !nama) continue;
    if (!nama) {
      warnings.push(`Baris ${r + 1}: nomor ${no} tanpa nama proyek — dilewati`);
      continue;
    }
    const paguV = cPagu !== null ? at(grid, r, cPagu) : null;
    const pagu = parsePagu(paguV);
    const durasiRaw = cDurasi !== null ? cellText(at(grid, r, cDurasi)) : null;
    const startV = cStart !== null ? at(grid, r, cStart) : null;
    const picRaw = cPic !== null ? textOrNull(at(grid, r, cPic)) : null;

    const milestones: ParsedMilestone[] = [];
    for (const s of stageCols) {
      if (s.col === null) continue;
      const v = at(grid, r, s.col);
      const raw = cellText(v);
      if (!raw) continue;
      let status: MilestoneStatusT;
      let date: Date | null = null;
      if (isUnknown(v)) status = 'UNKNOWN';
      else {
        date = parseStageDate(v, ref);
        if (date) status = date.getTime() > ref.getTime() ? 'SCHEDULED' : 'DONE';
        else status = 'DONE'; // "ok", "submit", "ok (klarif nego II)"
      }
      milestones.push({
        stage: s.key,
        order: s.order,
        rawValue: typeof v === 'number' && date ? date.toISOString().slice(0, 10) : raw,
        date,
        status,
      });
    }
    // Tahap terakhir = tahapan terjauh yang SUDAH terjadi. Tanggal masa depan = agenda (target).
    const reached = milestones.filter((m) => m.status === 'DONE');
    const last = reached.length ? reached.reduce((a, b) => (b.order > a.order ? b : a)) : null;
    if (typeof paguV === 'string' && pagu.ambiguous) {
      warnings.push(`Baris ${r + 1} (${nama}): pagu "${cellText(paguV)}" tidak baku — dibaca sebagai rentang`);
    }

    projects.push({
      rowNumber: r + 1,
      no,
      namaProyek: nama,
      lokasi: cLokasi !== null ? textOrNull(at(grid, r, cLokasi)) : null,
      paguRaw: cellText(paguV),
      paguMin: pagu.min,
      paguMax: pagu.max,
      durasiRaw,
      durasiBulan: parseDurasiBulan(durasiRaw),
      projectStartRaw: typeof startV === 'number' ? parseMonthDate(startV)?.toISOString().slice(0, 10) ?? String(startV) : cellText(startV),
      projectStart: parseMonthDate(startV),
      pic: picRaw,
      picList: splitList(picRaw),
      status: /\bkalah\b/i.test(nama) ? 'KALAH' : 'AKTIF',
      stageIndex: last ? last.order : 0,
      currentStage: last ? last.stage : null,
      milestones,
    });
  }
  return { title: findTitle(grid, h), projects, warnings };
}

// ─────────────────────────────────────────────────────────────
// Rekap Busdev 1 / 2
// ─────────────────────────────────────────────────────────────
export function parseRekapSheet(grid: Grid): ParsedRekapSheet {
  const warnings: string[] = [];
  const h = findHeaderRow(grid);
  const map = headerMap(grid, h);
  const cNama = col(map, 'nama proyek', 'proyek') ?? 1;
  const cLokasi = col(map, 'lokasi') ?? 2;
  const cPagu = col(map, 'pagu') ?? 3;
  const cKet = col(map, 'keterangan', 'ket') ?? cPagu + 1; // kolom E tanpa header

  const rows: ParsedRekapRow[] = [];
  let sheetTotal: number | null = null;
  for (let r = firstDataRow(grid, h); r < grid.length; r++) {
    const a = cellText(at(grid, r, 0));
    if (a && /^total/i.test(a)) {
      const t = at(grid, r, cPagu);
      sheetTotal = typeof t === 'number' ? t : parsePagu(t).min;
      continue;
    }
    const no = rowNo(at(grid, r, 0));
    const nama = cellText(at(grid, r, cNama));
    if (no === null && !nama) continue;
    if (!nama) continue;
    const paguV = at(grid, r, cPagu);
    const pagu = typeof paguV === 'number' ? paguV : parsePagu(paguV).min;
    const extras: string[] = [];
    (grid[r] || []).forEach((v, c) => {
      if (c > cKet) {
        const s = cellText(v);
        if (s) extras.push(s);
      }
    });
    rows.push({
      rowNumber: r + 1,
      no,
      namaProyek: nama,
      lokasi: textOrNull(at(grid, r, cLokasi)),
      pagu,
      keterangan: cellText(at(grid, r, cKet)),
      catatan: extras.length ? extras.join(' · ') : null,
    });
  }
  const computedTotal = rows.reduce((s, x) => s + (x.pagu || 0), 0);
  if (sheetTotal !== null && Math.abs(sheetTotal - computedTotal) > 1) {
    warnings.push(`Total di sheet (${sheetTotal}) berbeda dengan jumlah baris (${computedTotal})`);
  }
  return { title: findTitle(grid, h), rows, sheetTotal, computedTotal, warnings };
}

// ─────────────────────────────────────────────────────────────
// INV / JO
// ─────────────────────────────────────────────────────────────
export function parsePartnerSheet(grid: Grid): ParsedPartnerSheet {
  const warnings: string[] = [];
  const h = findHeaderRow(grid);
  const map = headerMap(grid, h);
  const c = {
    nama: col(map, 'investor', 'nama', 'mitra'),
    jabatan: col(map, 'jabatan'),
    perusahaan: col(map, 'perusahaan'),
    alamat: col(map, 'alamat'),
    tlp: col(map, 'tlp', 'telp', 'telepon', 'hp'),
    email: col(map, 'email', 'e mail'),
    bidang: col(map, 'bidang usaha', 'bidang'),
    sumber: col(map, 'sumber'),
    ket: col(map, 'ket', 'keterangan'),
  };
  const get = (r: number, k: keyof typeof c) => (c[k] === null ? null : at(grid, r, c[k]!));

  const rows: ParsedPartner[] = [];
  for (let r = firstDataRow(grid, h); r < grid.length; r++) {
    const no = rowNo(at(grid, r, 0));
    const nama = textOrNull(get(r, 'nama'));
    const perusahaan = textOrNull(get(r, 'perusahaan'));
    if (no === null && !nama && !perusahaan) continue;
    if (!nama && !perusahaan) {
      warnings.push(`Baris ${r + 1}: tanpa nama & perusahaan — dilewati`);
      continue;
    }
    const tlpRaw = get(r, 'tlp');
    const phones = normalizePhones(tlpRaw);
    const sumber = textOrNull(get(r, 'sumber'));
    rows.push({
      rowNumber: r + 1,
      no,
      nama,
      jabatan: textOrNull(get(r, 'jabatan')),
      perusahaan,
      alamat: textOrNull(get(r, 'alamat')),
      telepon: phones.length ? phones.join(' ; ') : null,
      teleponList: phones,
      email: textOrNull(get(r, 'email')),
      bidangUsaha: textOrNull(get(r, 'bidang')),
      sumber,
      sumberList: splitList(sumber),
      keterangan: textOrNull(get(r, 'ket')),
    });
  }
  return { title: findTitle(grid, h), rows, warnings };
}
