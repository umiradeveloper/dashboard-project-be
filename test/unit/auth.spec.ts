import { cookieOptions, jwtSecret } from '../../src/auth/auth.config';
import { LoginLimiter } from '../../src/auth/login-limiter';
import { hashPassword, isValidEmail, normalizeEmail, passwordProblem, verifyPassword } from '../../src/auth/password';

describe('UT-11 Aturan password & email', () => {
  it.each([
    ['pendek1', 'Password minimal 8 karakter.'],
    ['12345678', 'Password harus berisi huruf dan angka.'],
    ['tanpaangka', 'Password harus berisi huruf dan angka.'],
    ['a1'.repeat(37), 'Password maksimal 72 karakter.'],
    [undefined, 'Password minimal 8 karakter.'],
  ])('"%s" ditolak', (p, msg) => expect(passwordProblem(p)).toBe(msg));

  it('password valid diterima', () => expect(passwordProblem('Rahasia123')).toBeNull());
  it('email dinormalisasi', () => expect(normalizeEmail('  Budi@Umira.CO.ID ')).toBe('budi@umira.co.id'));
  it('format email', () => {
    expect(isValidEmail('budi@umira.co.id')).toBe(true);
    expect(isValidEmail('budi@umira')).toBe(false);
    expect(isValidEmail('budi umira@x.id')).toBe(false);
  });
});

describe('UT-12 Hash password (bcrypt)', () => {
  it('hash berbeda tiap kali & dapat diverifikasi', async () => {
    const a = await hashPassword('Rahasia123');
    const b = await hashPassword('Rahasia123');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword('Rahasia123', a)).toBe(true);
    expect(await verifyPassword('rahasia123', a)).toBe(false);
  });
  it('akun tidak ada → false (tetap melakukan perbandingan agar waktu respons sama)', async () => {
    expect(await verifyPassword('Rahasia123', null)).toBe(false);
  });
});

describe('UT-13 Pembatas percobaan login', () => {
  it('kunci setelah 5 gagal, terbuka setelah 15 menit, reset bila berhasil', () => {
    let t = 0;
    const lim = new LoginLimiter(5, 15 * 60_000, () => t);
    for (let i = 0; i < 4; i++) lim.fail('ip', 'a@x.id');
    expect(lim.lockedFor('ip', 'a@x.id')).toBe(0);
    lim.fail('ip', 'a@x.id');
    expect(lim.lockedFor('ip', 'a@x.id')).toBe(15 * 60_000);
    expect(lim.lockedFor('ip-lain', 'a@x.id')).toBe(0);
    expect(lim.lockedFor('ip', 'b@x.id')).toBe(0);
    t = 15 * 60_000 + 1;
    expect(lim.lockedFor('ip', 'a@x.id')).toBe(0);
    lim.fail('ip', 'a@x.id');
    lim.reset('ip', 'a@x.id');
    expect(lim.lockedFor('ip', 'a@x.id')).toBe(0);
  });
});

describe('UT-14 Konfigurasi sesi', () => {
  it('JWT_SECRET wajib (≥ 32 karakter) di produksi', () => {
    expect(() => jwtSecret({ NODE_ENV: 'production' } as any)).toThrow(/JWT_SECRET wajib/);
    expect(() => jwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'pendek' } as any)).toThrow();
    expect(jwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32) } as any)).toBe('x'.repeat(32));
  });
  it('cookie HttpOnly, SameSite=Lax, Secure di produksi, umur sesuai SESSION_HOURS', () => {
    const prod = cookieOptions({ NODE_ENV: 'production', SESSION_HOURS: '8' } as any);
    expect(prod).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 8 * 3600_000 });
    expect(cookieOptions({ NODE_ENV: 'development' } as any).secure).toBe(false);
    expect(cookieOptions({ NODE_ENV: 'production', COOKIE_SECURE: 'false' } as any).secure).toBe(false);
  });
});
