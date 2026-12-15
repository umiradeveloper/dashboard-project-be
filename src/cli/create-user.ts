/**
 * Membuat akun login dashboard dari terminal (dipakai untuk akun pertama).
 *   npm run user:create -- --email nama@umira.co.id --name "Nama Lengkap" --password "Rahasia123"
 * Bila email sudah ada: password di-reset dan akun diaktifkan kembali.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hashPassword, isValidEmail, normalizeEmail, passwordProblem } from '../auth/password';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

(async () => {
  const email = normalizeEmail(arg('email'));
  const name = (arg('name') || '').trim();
  const password = arg('password') || '';
  if (!isValidEmail(email) || name.length < 2) {
    console.error('Pemakaian: npm run user:create -- --email <email> --name "<nama>" --password "<password>"');
    process.exit(1);
  }
  const problem = passwordProblem(password);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const prisma = new PrismaClient();
  const passwordHash = await hashPassword(password);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({
      where: { email },
      data: { name, passwordHash, isActive: true, tokenVersion: { increment: 1 } },
    });
    console.log(`✔ Akun ${email} diperbarui: password di-reset dan akun aktif.`);
  } else {
    await prisma.user.create({ data: { email, name, passwordHash } });
    console.log(`✔ Akun ${email} (${name}) dibuat. Silakan login di dashboard.`);
  }
  await prisma.$disconnect();
})();
