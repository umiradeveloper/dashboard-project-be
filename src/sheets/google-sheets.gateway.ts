import { Logger } from '@nestjs/common';
import { drive, drive_v3 } from '@googleapis/drive';
import { sheets, sheets_v4 } from '@googleapis/sheets';
import { GoogleAuth, JWT } from 'google-auth-library';
import { Grid } from '../parsing/sheet-parsers';
import { SheetsGateway } from './sheets.gateway';
import { readXlsxBuffer } from './xlsx.gateway';

export interface GoogleCredentialsConfig {
  clientEmail?: string;
  privateKey?: string;
  keyFile?: string;
}

/** Hanya akses baca: Sheets untuk Google Sheet asli, Drive untuk file .xlsx yang diupload ke Drive. */
const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
];

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Membungkus nama tab agar aman dipakai pada notasi A1 (spasi, tanda kutip). */
export function a1Sheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/** Google menolak file Office (.xlsx) di Sheets API: "The document must not be an Office file". */
export function isOfficeFileError(e: unknown): boolean {
  const err = e as { message?: string; response?: { data?: { error?: { message?: string } } } };
  const msg = `${err?.message ?? ''} ${err?.response?.data?.error?.message ?? ''}`;
  return /not supported for this document|must not be an Office file/i.test(msg);
}

/**
 * Membaca Google Sheets lewat Google Sheets API v4 (spreadsheets.values.batchGet).
 * - valueRenderOption UNFORMATTED_VALUE  → angka tetap angka (pagu rekap)
 * - dateTimeRenderOption SERIAL_NUMBER   → tanggal konsisten sebagai serial, tidak bergantung locale
 *
 * Bila ID menunjuk file .xlsx yang diupload ke Google Drive (belum dikonversi ke Google Sheets),
 * Sheets API menolaknya. Gateway lalu mengunduh file lewat Drive API (files.get alt=media)
 * dan membacanya dengan parser xlsx — hasilnya tetap format grid yang sama.
 */
export class GoogleSheetsGateway implements SheetsGateway {
  readonly name = 'google';
  private readonly logger = new Logger(GoogleSheetsGateway.name);
  private auth: JWT | GoogleAuth | null = null;
  private sheetsClient: sheets_v4.Sheets | null = null;
  private driveClient: drive_v3.Drive | null = null;

  constructor(
    private readonly creds: GoogleCredentialsConfig,
    sheetsOverride?: sheets_v4.Sheets,
    driveOverride?: drive_v3.Drive,
  ) {
    if (sheetsOverride) this.sheetsClient = sheetsOverride;
    if (driveOverride) this.driveClient = driveOverride;
  }

  private getAuth(): JWT | GoogleAuth {
    if (this.auth) return this.auth;
    if (this.creds.clientEmail && this.creds.privateKey) {
      this.auth = new JWT({
        email: this.creds.clientEmail,
        key: this.creds.privateKey.replace(/\\n/g, '\n'),
        scopes: SCOPES,
      });
    } else if (this.creds.keyFile) {
      this.auth = new GoogleAuth({ keyFile: this.creds.keyFile, scopes: SCOPES });
    } else {
      throw new Error(
        'Kredensial Google belum diatur. Isi GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY atau GOOGLE_APPLICATION_CREDENTIALS.',
      );
    }
    return this.auth;
  }

  private getClient(): sheets_v4.Sheets {
    if (!this.sheetsClient) this.sheetsClient = sheets({ version: 'v4', auth: this.getAuth() });
    return this.sheetsClient;
  }

  private getDrive(): drive_v3.Drive {
    if (!this.driveClient) this.driveClient = drive({ version: 'v3', auth: this.getAuth() });
    return this.driveClient;
  }

  async readSheets(spreadsheetId: string, sheetNames: string[]): Promise<Record<string, Grid>> {
    if (!spreadsheetId) throw new Error('Spreadsheet ID kosong — periksa GOOGLE_SHEET_*_ID');
    try {
      return await this.readNativeSheet(spreadsheetId, sheetNames);
    } catch (e) {
      if (!isOfficeFileError(e)) throw e;
      this.logger.warn(`${spreadsheetId} adalah file Excel di Drive, bukan Google Sheet — dibaca lewat Drive API`);
      return this.readDriveXlsx(spreadsheetId, sheetNames);
    }
  }

  private async readNativeSheet(spreadsheetId: string, sheetNames: string[]): Promise<Record<string, Grid>> {
    const api = this.getClient();
    const ranges = sheetNames.map((n) => `${a1Sheet(n)}!A1:Z1000`);
    this.logger.log(`batchGet ${spreadsheetId} → ${sheetNames.join(', ')}`);
    const res = await api.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER',
      majorDimension: 'ROWS',
    });
    const out: Record<string, Grid> = {};
    const valueRanges = res.data.valueRanges || [];
    sheetNames.forEach((n, i) => {
      out[n] = ((valueRanges[i]?.values as Grid) || []).map((row) => row.map((v) => (v === '' ? null : v)));
    });
    return out;
  }

  private async readDriveXlsx(fileId: string, sheetNames: string[]): Promise<Record<string, Grid>> {
    const api = this.getDrive();
    const meta = await api.files.get({ fileId, fields: 'name,mimeType', supportsAllDrives: true });
    const mime = meta.data.mimeType;
    if (mime && mime !== XLSX_MIME) {
      throw new Error(`File "${meta.data.name}" bertipe ${mime}, bukan .xlsx atau Google Sheet.`);
    }
    const res = await api.files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' },
    );
    return readXlsxBuffer(res.data as unknown as ArrayBuffer, sheetNames, `"${meta.data.name ?? fileId}"`);
  }
}
