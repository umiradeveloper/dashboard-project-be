import {
  CellValue,
  cellText,
  parseUpdateDate,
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
export type MilestoneStatusT = 'DONE' | 'SCHEDULED' | 'IN_PROGRESS' | 'LOST' | 'UNKNOWN';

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
      else if (/^(wip|on ?progress|proses)$/i.test(raw)) status = 'IN_PROGRESS';
      else if (/^(lost|kalah|gugur|gagal)$/i.test(raw)) status = 'LOST';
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
      warnings.push(
        pagu.min === null
          ? `Baris ${r + 1} (${nama}): pagu "${cellText(paguV)}" tanpa satuan (M/jt) — tidak dihitung`
          : `Baris ${r + 1} (${nama}): pagu "${cellText(paguV)}" tidak baku — dibaca sebagai rentang`,
      );
    }
    const lost = milestones.some((m) => m.status === 'LOST');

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
      status: lost || /\bkalah\b/i.test(nama) ? 'KALAH' : 'AKTIF',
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

// ─────────────────────────────────────────────────────────────
// REKAPITULASI PROYEK
// ─────────────────────────────────────────────────────────────
export interface ParsedRecapRow {
  rowNumber: number;
  wilayah: 'W1' | 'W2' | null;
  no: number | null;
  namaProyek: string;
  owner: string | null;
  lokasi: string | null;
  nilai: number | null;
  modalAwal: number | null;
  kontakRaw: string | null;
  kontakNama: string | null;
  kontakJabatan: string | null;
  kontakTelepon: string | null;
}

export interface RecapAmount {
  nilai: number | null;
  modal: number | null;
}

export interface ParsedRecapSheet {
  title: string | null;
  asOf: Date | null;
  /** Persentase modal awal dari judul kolom, mis. "Modal Awal Proyek (30%)" → 30 */
  modalPct: number | null;
  rows: ParsedRecapRow[];
  sheetSubtotals: Partial<Record<'W1' | 'W2', RecapAmount>>;
  sheetTotal: RecapAmount | null;
  computedSubtotals: Record<'W1' | 'W2', { nilai: number; modal: number }>;
  computedTotal: { nilai: number; modal: number };
  warnings: string[];
}

const num = (v: CellValue): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const PHONE = /^\+?[\d\s().-]{8,}$/;

/** "Ibu Rahma;Quanta QS; 082314346065" → nama, jabatan, telepon. Urutan bebas, telepon dikenali dari angkanya. */
export function parseContact(v: CellValue): { nama: string | null; jabatan: string | null; telepon: string | null } {
  const s = cellText(v);
  if (!s || isUnknown(s)) return { nama: null, jabatan: null, telepon: null };
  const parts = s.split(/\s*;\s*|\s+-\s+/).map((x) => x.trim()).filter(Boolean);
  const phones = parts.filter((p) => PHONE.test(p) && p.replace(/\D/g, '').length >= 8);
  const words = parts.filter((p) => !phones.includes(p));
  return {
    nama: words[0] ?? null,
    jabatan: words.length > 1 ? words.slice(1).join(', ') : null,
    telepon: phones.length ? phones.flatMap((p) => (p.startsWith('+') ? [p.replace(/\s+/g, '')] : normalizePhones(p))).join(' ; ') : null,
  };
}

export function parseRecapSheet(grid: Grid): ParsedRecapSheet {
  const warnings: string[] = [];
  const h = findHeaderRow(grid);
  const header = (grid[h] || []).map((v) => normalizeHeader(v));
  const find = (...prefixes: string[]) => {
    const i = header.findIndex((x) => prefixes.some((p) => x === p || x.startsWith(p)));
    return i === -1 ? null : i;
  };
  const c = {
    nama: find('nama proyek', 'proyek'),
    owner: find('owner', 'pemilik'),
    lokasi: find('lokasi'),
    nilai: find('nilai proyek', 'nilai'),
    modal: find('modal'),
    kontak: find('kontak', 'contact'),
  };
  if (c.nama === null) throw new Error('Kolom "Nama Proyek" tidak ditemukan');
  const get = (r: number, k: keyof typeof c) => (c[k] === null ? null : at(grid, r, c[k]!));
  const modalHeader = c.modal === null ? '' : cellText(at(grid, h, c.modal)) || '';
  const pctMatch = modalHeader.match(/(\d+(?:[.,]\d+)?)\s*%/);
  const modalPct = pctMatch ? Number(pctMatch[1].replace(',', '.')) : null;
  const title = findTitle(grid, h);

  const rows: ParsedRecapRow[] = [];
  const sheetSubtotals: ParsedRecapSheet['sheetSubtotals'] = {};
  let sheetTotal: RecapAmount | null = null;
  let wilayah: 'W1' | 'W2' | null = null;

  for (let r = h + 1; r < grid.length; r++) {
    const a = cellText(at(grid, r, 0));
    const nama = cellText(at(grid, r, c.nama));
    // judul kelompok: "Wilayah 1" di kolom A (sel gabungan) atau di kolom nama tanpa nomor
    // (Google Sheets mengisi sel gabungan hanya di sel pertama; Excel menyalin nilainya ke semua sel gabungan)
    const groupLabel = !nama || nama === a ? a : !a && /^wilayah\s*\d+$/i.test(nama) ? nama : null;
    const w = groupLabel?.match(/^wilayah\s*(\d+)/i);
    if (w) {
      wilayah = w[1] === '1' ? 'W1' : w[1] === '2' ? 'W2' : null;
      if (!wilayah) warnings.push(`Baris ${r + 1}: "${a || nama}" bukan Wilayah 1/2`);
      continue;
    }
    const label = nama || a || '';
    if (/^sub\s*total/i.test(label)) {
      const key = (label.match(/wilayah\s*(\d)/i)?.[1] === '2' ? 'W2' : label.match(/wilayah\s*(\d)/i)?.[1] === '1' ? 'W1' : wilayah) as 'W1' | 'W2' | null;
      if (key) sheetSubtotals[key] = { nilai: num(get(r, 'nilai')), modal: num(get(r, 'modal')) };
      continue;
    }
    if (/^(grand\s*)?total$/i.test(label)) {
      sheetTotal = { nilai: num(get(r, 'nilai')), modal: num(get(r, 'modal')) };
      continue;
    }
    if (!nama) continue;
    const no = rowNo(at(grid, r, 0));
    const nilai = num(get(r, 'nilai'));
    let modal = num(get(r, 'modal'));
    if (nilai === null && modal === 0) modal = null; // rumus 30% × kosong
    if (nilai !== null && modal === null && modalPct !== null) modal = (nilai * modalPct) / 100;
    const kontakRaw = cellText(get(r, 'kontak'));
    const k = parseContact(kontakRaw);
    if (!wilayah) warnings.push(`Baris ${r + 1} (${nama}): tidak berada di bawah judul Wilayah 1/2`);
    rows.push({
      rowNumber: r + 1,
      wilayah,
      no,
      namaProyek: nama,
      owner: textOrNull(get(r, 'owner')),
      lokasi: textOrNull(get(r, 'lokasi')),
      nilai,
      modalAwal: modal,
      kontakRaw,
      kontakNama: k.nama,
      kontakJabatan: k.jabatan,
      kontakTelepon: k.telepon,
    });
  }

  // pemeriksaan data
  const seen = new Map<number, string[]>();
  rows.forEach((x) => x.no !== null && seen.set(x.no, [...(seen.get(x.no) || []), x.namaProyek]));
  seen.forEach((names, no) => names.length > 1 && warnings.push(`No ${no} dipakai ${names.length} kali: ${names.join(' & ')}`));
  const noValue = rows.filter((x) => x.nilai === null);
  if (noValue.length) warnings.push(`${noValue.length} proyek belum ada nilai: ${noValue.map((x) => x.namaProyek).join(', ')}`);

  const sum = (xs: ParsedRecapRow[], k: 'nilai' | 'modalAwal') => xs.reduce((s, x) => s + (x[k] ?? 0), 0);
  const computedSubtotals = {
    W1: { nilai: sum(rows.filter((x) => x.wilayah === 'W1'), 'nilai'), modal: sum(rows.filter((x) => x.wilayah === 'W1'), 'modalAwal') },
    W2: { nilai: sum(rows.filter((x) => x.wilayah === 'W2'), 'nilai'), modal: sum(rows.filter((x) => x.wilayah === 'W2'), 'modalAwal') },
  };
  const computedTotal = { nilai: sum(rows, 'nilai'), modal: sum(rows, 'modalAwal') };
  const off = (a: number | null | undefined, b: number) => a !== null && a !== undefined && Math.abs(a - b) > 1;
  (['W1', 'W2'] as const).forEach((w) => {
    const st = sheetSubtotals[w];
    if (st && (off(st.nilai, computedSubtotals[w].nilai) || off(st.modal, computedSubtotals[w].modal))) {
      warnings.push(`Subtotal ${w === 'W1' ? 'Wilayah 1' : 'Wilayah 2'} di sheet berbeda dengan jumlah barisnya`);
    }
  });
  if (sheetTotal && (off(sheetTotal.nilai, computedTotal.nilai) || off(sheetTotal.modal, computedTotal.modal))) {
    warnings.push('TOTAL di sheet berbeda dengan jumlah semua baris');
  }

  return { title, asOf: parseUpdateDate(title), modalPct, rows, sheetSubtotals, sheetTotal, computedSubtotals, computedTotal, warnings };
}
