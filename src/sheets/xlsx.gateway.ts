import * as path from 'path';
import ExcelJS from 'exceljs';
import { Grid } from '../parsing/sheet-parsers';
import { CellValue, dateToSerial } from '../parsing/values';
import { SheetsGateway } from './sheets.gateway';

/**
 * Membaca file .xlsx dan menghasilkan grid dengan format yang SAMA seperti
 * respons Google Sheets API (UNFORMATTED_VALUE + SERIAL_NUMBER). Dipakai untuk
 * mode offline (SHEETS_SOURCE=xlsx), seed awal, pengujian, dan file .xlsx di Google Drive.
 * "spreadsheetId" pada mode ini = path file.
 */
export class XlsxSheetsGateway implements SheetsGateway {
  readonly name = 'xlsx';

  constructor(private readonly baseDir = process.cwd()) {}

  async readSheets(spreadsheetId: string, sheetNames: string[]): Promise<Record<string, Grid>> {
    const file = path.isAbsolute(spreadsheetId) ? spreadsheetId : path.join(this.baseDir, spreadsheetId);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    return workbookToGrids(wb, sheetNames, path.basename(file));
  }
}

/** Membaca isi file .xlsx dari memori (mis. hasil unduhan Google Drive). */
export async function readXlsxBuffer(buffer: ArrayBuffer | Buffer, sheetNames: string[], label = 'file .xlsx'): Promise<Record<string, Grid>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  return workbookToGrids(wb, sheetNames, label);
}

function workbookToGrids(wb: ExcelJS.Workbook, sheetNames: string[], label: string): Record<string, Grid> {
  const out: Record<string, Grid> = {};
  for (const name of sheetNames) {
    const ws = wb.getWorksheet(name);
    if (!ws) throw new Error(`Tab "${name}" tidak ada di ${label}`);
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
