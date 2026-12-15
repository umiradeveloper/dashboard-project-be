import bcrypt from 'bcryptjs';

const ROUNDS = 12;
/** Hash pengganti agar waktu respons sama walau email tidak terdaftar (dibuat sekali). */
let dummyHash: string | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hashSync('umira-dummy-password-0', ROUNDS));

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) {
    await bcrypt.compare(plain, getDummyHash());
    return false;
  }
  return bcrypt.compare(plain, hash);
}

/** Aturan password: minimal 8 karakter, berisi huruf dan angka. Mengembalikan pesan error atau null. */
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== 'string' || p.length < 8) return 'Password minimal 8 karakter.';
  if (p.length > 72) return 'Password maksimal 72 karakter.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password harus berisi huruf dan angka.';
  return null;
}

export function normalizeEmail(e: unknown): string {
  return typeof e === 'string' ? e.trim().toLowerCase() : '';
}

export function isValidEmail(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 191;
}
