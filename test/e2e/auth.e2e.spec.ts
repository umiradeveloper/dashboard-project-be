/**
 * Pengujian end-to-end fitur login (email & password, satu peran) terhadap MySQL nyata.
 */
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'mysql://umira:umira_pass@localhost:3306/umira_monitoring_test';
process.env.SHEETS_SOURCE = 'xlsx';
process.env.SYNC_TOKEN = 'rahasia-uji';
process.env.SYNC_INTERVAL_MINUTES = '0';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'e2e-secret-0123456789abcdef0123456789abcdef';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { configureApp } from '../../src/main';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('E2E Login & Pengguna', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const server = () => app.getHttpServer();

  async function makeUser(email: string, password = 'Rahasia123', name = 'Pengguna Uji') {
    return prisma.user.create({ data: { email, name, passwordHash: await hashPassword(password) } });
  }
  async function loginAgent(email: string, password = 'Rahasia123') {
    const a = request.agent(server());
    await a.post('/api/auth/login').send({ email, password }).expect(200);
    return a;
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.user.deleteMany();
    await makeUser('admin@umira.co.id', 'Rahasia123', 'Admin Umira');
  });

  afterAll(async () => {
    await app.close();
  });

  it('AU-01 semua halaman data wajib login (401 tanpa sesi)', async () => {
    for (const url of ['/api/dashboard/summary', '/api/busdev', '/api/busdev/1', '/api/rekap', '/api/partners', '/api/partners/facets', '/api/sync/status', '/api/sync/logs', '/api/users', '/api/auth/me']) {
      const res = await request(server()).get(url);
      expect([url, res.status]).toEqual([url, 401]);
      expect(res.body.message).toMatch(/Silakan masuk/);
    }
    await request(server()).get('/api/health').expect(200); // health tetap publik
  });

  it('AU-02 password salah & email tak terdaftar → pesan sama (tidak membocorkan akun)', async () => {
    const a = await request(server()).post('/api/auth/login').send({ email: 'admin@umira.co.id', password: 'Salah12345' }).expect(401);
    const b = await request(server()).post('/api/auth/login').send({ email: 'tidakada@umira.co.id', password: 'Salah12345' }).expect(401);
    expect(a.body.message).toBe('Email atau password salah.');
    expect(b.body.message).toBe(a.body.message);
    await request(server()).post('/api/auth/login').send({}).expect(400);
  });

  it('AU-03 login berhasil → cookie HttpOnly + SameSite=Lax, /me mengembalikan pengguna tanpa hash', async () => {
    const res = await request(server()).post('/api/auth/login').send({ email: 'admin@umira.co.id', password: 'Rahasia123' }).expect(200);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/^umira_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(res.body.user).toMatchObject({ email: 'admin@umira.co.id', name: 'Admin Umira', isActive: true });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    const me = await request(server()).get('/api/auth/me').set('Cookie', cookie.split(';')[0]).expect(200);
    expect(me.body.user.email).toBe('admin@umira.co.id');
    expect(me.body.user.exp).toBeUndefined();
    // waktu berakhir sesi = 12 jam setelah login (SESSION_HOURS default), dihitung dari jam server
    const left = Date.parse(me.body.expiresAt) - Date.parse(me.body.serverTime);
    expect(left).toBeGreaterThan(12 * 3600_000 - 60_000);
    expect(left).toBeLessThanOrEqual(12 * 3600_000);
    expect(Date.parse(res.body.expiresAt)).toBe(Date.parse(me.body.expiresAt));
  });

  it('AU-04 email tidak peka huruf besar/kecil & spasi', async () => {
    await request(server()).post('/api/auth/login').send({ email: '  ADMIN@Umira.co.id ', password: 'Rahasia123' }).expect(200);
  });

  it('AU-05 5 kali salah → dikunci 15 menit (429), walau password benar', async () => {
    await makeUser('kunci@umira.co.id');
    for (let i = 0; i < 5; i++) {
      await request(server()).post('/api/auth/login').send({ email: 'kunci@umira.co.id', password: 'Salah12345' }).expect(401);
    }
    const res = await request(server()).post('/api/auth/login').send({ email: 'kunci@umira.co.id', password: 'Rahasia123' }).expect(429);
    expect(res.body.message).toMatch(/Coba lagi dalam 15 menit/);
  });

  it('AU-06 keluar → cookie dihapus, sesi tidak bisa dipakai', async () => {
    const a = await loginAgent('admin@umira.co.id');
    await a.get('/api/auth/me').expect(200);
    const out = await a.post('/api/auth/logout').expect(200);
    expect(out.headers['set-cookie'][0]).toMatch(/umira_session=;.*Expires=Thu, 01 Jan 1970/);
    await a.get('/api/auth/me').expect(401);
  });

  it('AU-07 token dipalsukan atau kedaluwarsa ditolak', async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@umira.co.id' } });
    const forged = jwt.sign({ sub: admin.id, tv: admin.tokenVersion }, 'rahasia-lain-0123456789abcdef0123456789', { issuer: 'umira-monitoring' });
    await request(server()).get('/api/auth/me').set('Cookie', `umira_session=${forged}`).expect(401);
    const expired = jwt.sign({ sub: admin.id, tv: admin.tokenVersion }, process.env.JWT_SECRET!, { issuer: 'umira-monitoring', expiresIn: -10 });
    await request(server()).get('/api/auth/me').set('Cookie', `umira_session=${expired}`).expect(401);
    const valid = jwt.sign({ sub: admin.id, tv: admin.tokenVersion }, process.env.JWT_SECRET!, { issuer: 'umira-monitoring', expiresIn: 60 });
    await request(server()).get('/api/auth/me').set('Authorization', `Bearer ${valid}`).expect(200);
  });

  it('AU-08 ganti password: validasi, sesi lain berakhir, sesi sendiri tetap jalan', async () => {
    await makeUser('ganti@umira.co.id', 'Lama12345');
    const laptop = await loginAgent('ganti@umira.co.id', 'Lama12345');
    const hp = await loginAgent('ganti@umira.co.id', 'Lama12345');
    await laptop.post('/api/auth/change-password').send({ currentPassword: 'Keliru123', newPassword: 'Baru12345' }).expect(400);
    const weak = await laptop.post('/api/auth/change-password').send({ currentPassword: 'Lama12345', newPassword: 'pendek' }).expect(400);
    expect(weak.body.message).toBe('Password minimal 8 karakter.');
    const noDigit = await laptop.post('/api/auth/change-password').send({ currentPassword: 'Lama12345', newPassword: 'tanpaangka' }).expect(400);
    expect(noDigit.body.message).toBe('Password harus berisi huruf dan angka.');
    await laptop.post('/api/auth/change-password').send({ currentPassword: 'Lama12345', newPassword: 'Baru12345' }).expect(200);
    await laptop.get('/api/auth/me').expect(200); // sesi yang dipakai tetap
    await hp.get('/api/auth/me').expect(401); // sesi lain berakhir
    await request(server()).post('/api/auth/login').send({ email: 'ganti@umira.co.id', password: 'Lama12345' }).expect(401);
    await request(server()).post('/api/auth/login').send({ email: 'ganti@umira.co.id', password: 'Baru12345' }).expect(200);
  });

  it('AU-09 tambah pengguna: validasi & email ganda', async () => {
    const a = await loginAgent('admin@umira.co.id');
    expect((await a.post('/api/users').send({ name: 'B', email: 'b@umira.co.id', password: 'Rahasia123' }).expect(400)).body.message).toBe('Nama minimal 2 karakter.');
    expect((await a.post('/api/users').send({ name: 'Budi', email: 'bukan-email', password: 'Rahasia123' }).expect(400)).body.message).toBe('Format email tidak valid.');
    expect((await a.post('/api/users').send({ name: 'Budi', email: 'budi@umira.co.id', password: '12345678' }).expect(400)).body.message).toBe('Password harus berisi huruf dan angka.');
    const ok = await a.post('/api/users').send({ name: '  Budi  Santoso ', email: 'Budi@Umira.co.id', password: 'Rahasia123' }).expect(201);
    expect(ok.body).toMatchObject({ name: 'Budi Santoso', email: 'budi@umira.co.id', isActive: true });
    expect(ok.body.passwordHash).toBeUndefined();
    const dup = await a.post('/api/users').send({ name: 'Budi 2', email: 'budi@umira.co.id', password: 'Rahasia123' }).expect(409);
    expect(dup.body.message).toBe('Email budi@umira.co.id sudah terdaftar.');
    const stored = await prisma.user.findUniqueOrThrow({ where: { email: 'budi@umira.co.id' } });
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$12\$/); // bcrypt, bukan teks asli
    const list = (await a.get('/api/users').expect(200)).body;
    expect(list.some((u: any) => u.email === 'budi@umira.co.id')).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/passwordHash/);
  });

  it('AU-10 nonaktifkan pengguna → sesinya langsung berakhir & tidak bisa login; aktifkan lagi bisa', async () => {
    const admin = await loginAgent('admin@umira.co.id');
    const budi = await loginAgent('budi@umira.co.id');
    const id = (await prisma.user.findUniqueOrThrow({ where: { email: 'budi@umira.co.id' } })).id;
    await admin.patch(`/api/users/${id}`).send({ isActive: false }).expect(200);
    await budi.get('/api/dashboard/summary').expect(401);
    const res = await request(server()).post('/api/auth/login').send({ email: 'budi@umira.co.id', password: 'Rahasia123' }).expect(401);
    expect(res.body.message).toMatch(/dinonaktifkan/);
    await admin.patch(`/api/users/${id}`).send({ isActive: true }).expect(200);
    await loginAgent('budi@umira.co.id');
  });

  it('AU-11 reset password pengguna lain → sesi lamanya berakhir; aturan akun sendiri', async () => {
    const admin = await loginAgent('admin@umira.co.id');
    const budi = await loginAgent('budi@umira.co.id');
    const budiId = (await prisma.user.findUniqueOrThrow({ where: { email: 'budi@umira.co.id' } })).id;
    const adminId = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@umira.co.id' } })).id;
    await admin.patch(`/api/users/${budiId}`).send({ password: 'Reset2026x' }).expect(200);
    await budi.get('/api/auth/me').expect(401);
    await loginAgent('budi@umira.co.id', 'Reset2026x');
    const self = await admin.patch(`/api/users/${adminId}`).send({ isActive: false }).expect(400);
    expect(self.body.message).toBe('Anda tidak dapat menonaktifkan akun Anda sendiri.');
    await admin.patch(`/api/users/${adminId}`).send({ password: 'Coba12345' }).expect(400);
    await admin.patch('/api/users/999999').send({ name: 'X Y' }).expect(404);
  });

  it('AU-12 sinkronisasi: boleh dengan login atau header x-sync-token', async () => {
    const admin = await loginAgent('admin@umira.co.id');
    expect((await admin.post('/api/sync').expect(200)).body.status).toBe('SUCCESS');
    await request(server()).post('/api/sync').set('x-sync-token', 'rahasia-uji').expect(200);
    await request(server()).post('/api/sync').expect(401);
  });
});
