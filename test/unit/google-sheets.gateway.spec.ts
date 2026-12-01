import * as fs from 'fs';
import * as path from 'path';
import { a1Sheet, GoogleSheetsGateway, isOfficeFileError } from '../../src/sheets/google-sheets.gateway';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Error persis seperti yang dikembalikan Google saat ID menunjuk file .xlsx di Drive. */
function officeError() {
  return Object.assign(
    new Error('This operation is not supported for this document. The document must not be an Office file. Please use the Drive API to access this file.'),
    { code: 400 },
  );
}
function mockDrive(file: string, mimeType = XLSX_MIME) {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'fixtures', file));
  const get = jest.fn().mockImplementation((params: any) =>
    params.alt === 'media'
      ? Promise.resolve({ data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) })
      : Promise.resolve({ data: { name: file, mimeType } }),
  );
  return { drive: { files: { get } } as any, get };
}

function mockClient(values: unknown[][][]) {
  const batchGet = jest.fn().mockResolvedValue({
    data: { valueRanges: values.map((v) => ({ values: v })) },
  });
  return { client: { spreadsheets: { values: { batchGet } } } as any, batchGet };
}

describe('UT-10 GoogleSheetsGateway (Google Sheets API v4)', () => {
  it('memanggil spreadsheets.values.batchGet dengan parameter yang benar', async () => {
    const { client, batchGet } = mockClient([[['No']], [['No']]]);
    const gw = new GoogleSheetsGateway({}, client);
    await gw.readSheets('SHEET_ID_123', ['BD1', 'Rekap Busdev 1']);
    expect(batchGet).toHaveBeenCalledWith({
      spreadsheetId: 'SHEET_ID_123',
      ranges: ["'BD1'!A1:Z1000", "'Rekap Busdev 1'!A1:Z1000"],
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER',
      majorDimension: 'ROWS',
    });
  });

  it('memetakan hasil per nama tab & mengubah "" menjadi null', async () => {
    const { client } = mockClient([[['No', '', 'Lokasi'], [1, 'A', '']], []]);
    const gw = new GoogleSheetsGateway({}, client);
    const res = await gw.readSheets('X', ['INV', 'JO']);
    expect(res.INV).toEqual([['No', null, 'Lokasi'], [1, 'A', null]]);
    expect(res.JO).toEqual([]);
  });

  it('nama tab dengan tanda kutip di-escape untuk notasi A1', () => {
    expect(a1Sheet("Busdev's 1")).toBe("'Busdev''s 1'");
  });

  it('menolak spreadsheet ID kosong', async () => {
    const { client } = mockClient([]);
    await expect(new GoogleSheetsGateway({}, client).readSheets('', ['BD1'])).rejects.toThrow(/Spreadsheet ID kosong/);
  });

  it('pesan jelas bila kredensial service account belum diatur', async () => {
    await expect(new GoogleSheetsGateway({}).readSheets('X', ['BD1'])).rejects.toThrow(/Kredensial Google belum diatur/);
  });

  it('membuat klien JWT bila email + private key tersedia (tanpa panggilan jaringan)', () => {
    const gw = new GoogleSheetsGateway({ clientEmail: 'sa@proj.iam.gserviceaccount.com', privateKey: 'dummy\\nkey' });
    expect(() => (gw as any).getClient()).not.toThrow();
  });

  it('mengenali error "must not be an Office file" dari Google', () => {
    expect(isOfficeFileError(officeError())).toBe(true);
    expect(isOfficeFileError(Object.assign(new Error('Requested entity was not found.'), { code: 404 }))).toBe(false);
  });

  it('ID file .xlsx di Drive → otomatis dibaca lewat Drive API (files.get alt=media)', async () => {
    const batchGet = jest.fn().mockRejectedValue(officeError());
    const { drive, get } = mockDrive('Monitoring_Busdev.xlsx');
    const gw = new GoogleSheetsGateway({}, { spreadsheets: { values: { batchGet } } } as any, drive);
    const res = await gw.readSheets('XLSX_FILE_ID', ['BD1', 'Rekap Busdev 1']);
    expect(get).toHaveBeenCalledWith({ fileId: 'XLSX_FILE_ID', alt: 'media', supportsAllDrives: true }, { responseType: 'arraybuffer' });
    expect(res.BD1[1][1]).toBe('Nama Proyek');
    expect(res['Rekap Busdev 1'].length).toBeGreaterThan(20);
  });

  it('file Drive yang bukan .xlsx ditolak dengan pesan jelas', async () => {
    const batchGet = jest.fn().mockRejectedValue(officeError());
    const { drive } = mockDrive('Monitoring_Busdev.xlsx', 'application/msword');
    const gw = new GoogleSheetsGateway({}, { spreadsheets: { values: { batchGet } } } as any, drive);
    await expect(gw.readSheets('DOC_ID', ['BD1'])).rejects.toThrow(/bukan .xlsx atau Google Sheet/);
  });

  it('error lain dari Sheets API tidak memicu Drive API', async () => {
    const batchGet = jest.fn().mockRejectedValue(Object.assign(new Error('forbidden'), { code: 403 }));
    const { drive, get } = mockDrive('Monitoring_Busdev.xlsx');
    const gw = new GoogleSheetsGateway({}, { spreadsheets: { values: { batchGet } } } as any, drive);
    await expect(gw.readSheets('X', ['BD1'])).rejects.toThrow('forbidden');
    expect(get).not.toHaveBeenCalled();
  });
});
