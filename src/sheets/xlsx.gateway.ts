import * as path from 'path';
import ExcelJS from 'exceljs';
import { Grid } from '../parsing/sheet-parsers';
import { CellValue, dateToSerial } from '../parsing/values';
import { SheetsGateway } from './sheets.gateway';

/**
 * Membaca file .xlsx dan menghasilkan grid dengan format yang SAMA seperti
 * respons Google Sheets API (UNFORMATTED_VALUE + SERIAL_NUMBER). Dipakai untuk
 * mode offline (SHEETS_SOURCE=xlsx), seed awal, dan pengujian.
 * "spreadsheetId" pada mode ini = path file.
 */
export class XlsxSheetsGateway implements SheetsGateway {
  readonly name = 'xlsx';

  private readonly hidden = new Map<string, string[]>();

  constructor(private readonly baseDir = process.cwd()) {}

  hiddenSheets(spreadsheetId: string): string[] {
    return this.hidden.get(spreadsheetId) ?? [];
  }

  async readSheets(spreadsheetId: string, sheetNames: string[]): Promise<Record<string, Grid>> {
    const file = path.isAbsolute(spreadsheetId) ? spreadsheetId : path.join(this.baseDir, spreadsheetId);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    // state 'hidden' / 'veryHidden' = tab disembunyikan di Excel
    this.hidden.set(spreadsheetId, wb.worksheets.filter((w) => w.state && w.state !== 'visible').map((w) => w.name));
    const out: Record<string, Grid> = {};
    for (const name of sheetNames) {
      const ws = wb.getWorksheet(name);
      if (!ws) continue; // tab tidak ada → tidak dikembalikan (SyncService yang menentukan gagal/dilewati)
      const grid: Grid = [];
      ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        const values: CellValue[] = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          values[colNumber - 1] = toPlain(cell.value);
        });
        grid[rowNumber - 1] = values;
      });
      for (let i = 0; i < grid.length; i++) if (!grid[i]) grid[i] = [];
      out[name] = grid;
    }
    return out;
  }
}

function toPlain(v: ExcelJS.CellValue): CellValue {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return dateToSerial(v);
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('result' in o) return toPlain(o.result as ExcelJS.CellValue);
    if ('richText' in o) return (o.richText as Array<{ text: string }>).map((t) => t.text).join('');
    if ('text' in o) return String(o.text);
    if ('error' in o) return null;
    return null;
  }
  return v as CellValue;
}
