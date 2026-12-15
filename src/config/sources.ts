export type SourceKind = 'BUSDEV' | 'REKAP' | 'RECAP' | 'PARTNER';

export interface SourceDef {
  key: string; // kunci internal, mis. BD1
  label: string;
  kind: SourceKind;
  workbook: 'busdev' | 'investor';
  sheetName: string;
  wilayah?: 'W1' | 'W2';
  partnerType?: 'INVESTOR' | 'JO';
  /** Tab boleh belum ada: bila tidak ditemukan, dilewati tanpa membuat sinkronisasi gagal. */
  optional?: boolean;
}

/** Daftar sheet yang diakomodasi — mengikuti 2 file Excel sumber (7 tab). */
export function buildSources(env: NodeJS.ProcessEnv = process.env): SourceDef[] {
  return [
    { key: 'BD1', label: 'Busdev Wilayah 1', kind: 'BUSDEV', workbook: 'busdev', sheetName: env.SHEET_BD1 || 'BD1', wilayah: 'W1' },
    { key: 'BD2', label: 'Busdev Wilayah 2', kind: 'BUSDEV', workbook: 'busdev', sheetName: env.SHEET_BD2 || 'BD2', wilayah: 'W2' },
    { key: 'REKAP1', label: 'Rekap Busdev 1', kind: 'REKAP', workbook: 'busdev', sheetName: env.SHEET_REKAP1 || 'Rekap Busdev 1', wilayah: 'W1' },
    { key: 'REKAP2', label: 'Rekap Busdev 2', kind: 'REKAP', workbook: 'busdev', sheetName: env.SHEET_REKAP2 || 'Rekap Busdev 2', wilayah: 'W2' },
    { key: 'REKAPITULASI', label: 'Rekapitulasi Proyek', kind: 'RECAP', workbook: 'busdev', sheetName: env.SHEET_REKAPITULASI || 'REKAPITULASI PROYEK', optional: true },
    { key: 'INV', label: 'Monitoring Investor', kind: 'PARTNER', workbook: 'investor', sheetName: env.SHEET_INV || 'INV', partnerType: 'INVESTOR' },
    { key: 'JO', label: 'Monitoring JO', kind: 'PARTNER', workbook: 'investor', sheetName: env.SHEET_JO || 'JO', partnerType: 'JO' },
  ];
}

export function workbookIds(env: NodeJS.ProcessEnv = process.env): Record<'busdev' | 'investor', string> {
  if ((env.SHEETS_SOURCE || 'google') === 'xlsx') {
    return {
      busdev: env.XLSX_BUSDEV_PATH || './data/Monitoring_Busdev.xlsx',
      investor: env.XLSX_INVESTOR_PATH || './data/Monitoring_Investor.xlsx',
    };
  }
  return {
    busdev: env.GOOGLE_SHEET_BUSDEV_ID || '',
    investor: env.GOOGLE_SHEET_INVESTOR_ID || '',
  };
}

export function referenceDate(env: NodeJS.ProcessEnv = process.env, now = new Date()): Date {
  const s = env.REFERENCE_DATE;
  if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00Z`);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
