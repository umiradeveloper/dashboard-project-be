import { Logger } from '@nestjs/common';
import { sheets, sheets_v4 } from '@googleapis/sheets';
import { GoogleAuth, JWT } from 'google-auth-library';
import { Grid } from '../parsing/sheet-parsers';
import { SheetsGateway } from './sheets.gateway';

export interface GoogleCredentialsConfig {
  clientEmail?: string;
  privateKey?: string;
  keyFile?: string;
}

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly'];

/** Membungkus nama tab agar aman dipakai pada notasi A1 (spasi, tanda kutip). */
export function a1Sheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/**
 * Membaca Google Sheets lewat Google Sheets API v4 (spreadsheets.values.batchGet).
 * - valueRenderOption UNFORMATTED_VALUE  → angka tetap angka (pagu rekap)
 * - dateTimeRenderOption SERIAL_NUMBER   → tanggal konsisten sebagai serial, tidak bergantung locale
 * - majorDimension ROWS
 */
export class GoogleSheetsGateway implements SheetsGateway {
  readonly name = 'google';
  private readonly logger = new Logger(GoogleSheetsGateway.name);
  private client: sheets_v4.Sheets | null = null;
  private readonly hidden = new Map<string, string[]>();

  constructor(
    private readonly creds: GoogleCredentialsConfig,
    clientOverride?: sheets_v4.Sheets,
  ) {
    if (clientOverride) this.client = clientOverride;
  }

  private getClient(): sheets_v4.Sheets {
    if (this.client) return this.client;
    let auth: JWT | GoogleAuth;
    if (this.creds.clientEmail && this.creds.privateKey) {
      auth = new JWT({
        email: this.creds.clientEmail,
        key: this.creds.privateKey.replace(/\\n/g, '\n'),
        scopes: SCOPES,
      });
    } else if (this.creds.keyFile) {
      auth = new GoogleAuth({ keyFile: this.creds.keyFile, scopes: SCOPES });
    } else {
      throw new Error(
        'Kredensial Google belum diatur. Isi GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY atau GOOGLE_APPLICATION_CREDENTIALS.',
      );
    }
    this.client = sheets({ version: 'v4', auth });
    return this.client;
  }

  async readSheets(spreadsheetId: string, sheetNames: string[]): Promise<Record<string, Grid>> {
    if (!spreadsheetId) throw new Error('Spreadsheet ID kosong — periksa GOOGLE_SHEET_*_ID');
    const api = this.getClient();
    // Nama tab yang tidak ada membuat batchGet gagal seluruhnya ("Unable to parse range"),
    // jadi daftar tab diambil dulu dan hanya tab yang ada yang dibaca.
    const meta = await api.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties(title,hidden)' });
    const props = (meta.data.sheets || []).map((s) => s.properties).filter((p) => p?.title) as sheets_v4.Schema$SheetProperties[];
    const existing = new Set(props.map((p) => p.title as string));
    this.hidden.set(spreadsheetId, props.filter((p) => p.hidden).map((p) => p.title as string));
    const wanted = sheetNames.filter((n) => existing.has(n));
    if (!wanted.length) return {};
    const ranges = wanted.map((n) => `${a1Sheet(n)}!A1:Z1000`);
    this.logger.log(`batchGet ${spreadsheetId} → ${wanted.join(', ')}`);
    const res = await api.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER',
      majorDimension: 'ROWS',
    });
    const out: Record<string, Grid> = {};
    const valueRanges = res.data.valueRanges || [];
    wanted.forEach((n, i) => {
      out[n] = ((valueRanges[i]?.values as Grid) || []).map((row) => row.map((v) => (v === '' ? null : v)));
    });
    return out;
  }

  hiddenSheets(spreadsheetId: string): string[] {
    return this.hidden.get(spreadsheetId) ?? [];
  }
}
