import { a1Sheet, GoogleSheetsGateway } from '../../src/sheets/google-sheets.gateway';

function mockClient(values: unknown[][][], titles: string[] = ['BD1', 'Rekap Busdev 1', 'INV', 'JO'], hidden: string[] = []) {
  const batchGet = jest.fn().mockResolvedValue({
    data: { valueRanges: values.map((v) => ({ values: v })) },
  });
  const get = jest.fn().mockResolvedValue({ data: { sheets: titles.map((title) => ({ properties: { title, hidden: hidden.includes(title) || undefined } })) } });
  return { client: { spreadsheets: { get, values: { batchGet } } } as any, batchGet, get };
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

  it('tab yang belum ada tidak diminta ke batchGet (agar tab lain tetap terbaca) dan tidak dikembalikan', async () => {
    const { client, batchGet, get } = mockClient([[['No']]], ['BD1', 'BD2']);
    const res = await new GoogleSheetsGateway({}, client).readSheets('X', ['BD1', 'REKAPITULASI PROYEK']);
    expect(get).toHaveBeenCalledWith({ spreadsheetId: 'X', fields: 'sheets.properties(title,hidden)' });
    expect(batchGet.mock.calls[0][0].ranges).toEqual(["'BD1'!A1:Z1000"]);
    expect(Object.keys(res)).toEqual(['BD1']);
  });

  it('mencatat tab yang disembunyikan (hidden) per spreadsheet; tab tersembunyi tetap dibaca', async () => {
    const { client, batchGet } = mockClient([[['No']], [['No']]], ['BD1', 'BD2', 'REKAPITULASI PROYEK'], ['BD1', 'BD2']);
    const gw = new GoogleSheetsGateway({}, client);
    expect(gw.hiddenSheets('X')).toEqual([]); // belum pernah dibaca
    const res = await gw.readSheets('X', ['BD1', 'REKAPITULASI PROYEK']);
    expect(Object.keys(res)).toEqual(['BD1', 'REKAPITULASI PROYEK']);
    expect(batchGet.mock.calls[0][0].ranges).toHaveLength(2);
    expect(gw.hiddenSheets('X')).toEqual(['BD1', 'BD2']);
    expect(gw.hiddenSheets('Y')).toEqual([]);
  });
});
