import { Grid } from '../parsing/sheet-parsers';

export const SHEETS_GATEWAY = Symbol('SHEETS_GATEWAY');

/**
 * Abstraksi pembaca spreadsheet. Implementasi utama: Google Sheets API.
 * Implementasi xlsx dipakai untuk pengembangan offline & pengujian.
 * Nilai tanggal dikembalikan sebagai serial number (format Google Sheets UNFORMATTED_VALUE).
 */
export interface SheetsGateway {
  readonly name: string;
  /** Membaca beberapa tab sekaligus dari 1 spreadsheet. Key hasil = nama tab; tab yang tidak ada tidak dikembalikan. */
  readSheets(spreadsheetId: string, sheetNames: string[]): Promise<Record<string, Grid>>;
  /**
   * Tab yang disembunyikan (hidden) di spreadsheet, menurut pembacaan readSheets terakhir.
   * Dipakai untuk ikut menyembunyikan menu dashboard. Tidak diimplementasikan → dianggap tidak ada yang disembunyikan.
   */
  hiddenSheets?(spreadsheetId: string): string[];
}
