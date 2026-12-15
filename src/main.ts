import 'reflect-metadata';
import { INestApplication, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { jwtSecret } from './auth/auth.config';

/** Konfigurasi bersama untuk server & pengujian. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // IP asli pengguna dari proxy Next.js (x-forwarded-for) — dipakai pembatas percobaan login
  (app as NestExpressApplication).set('trust proxy', process.env.TRUST_PROXY || 'loopback');
  app.enableCors({ origin: (process.env.CORS_ORIGIN || 'http://localhost:3000').split(','), credentials: true });
  return app;
}

export async function bootstrap() {
  jwtSecret(); // gagal lebih awal bila JWT_SECRET kosong di produksi
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  app.enableShutdownHooks();
  const port = Number(process.env.PORT || 4000);
  await app.listen(port);
  Logger.log(`API berjalan di http://localhost:${port}/api`, 'Bootstrap');
}

if (require.main === module) bootstrap();
