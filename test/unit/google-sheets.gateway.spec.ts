import { a1Sheet, GoogleSheetsGateway } from '../../src/sheets/google-sheets.gateway';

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
});
