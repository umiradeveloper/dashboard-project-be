/**
 * Jalankan sinkronisasi sekali dari terminal:  npm run sync
 * (mode mengikuti SHEETS_SOURCE di .env)
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { SyncService } from '../sync/sync.service';

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  const res = await app.get(SyncService).syncAll('CLI');
  for (const s of res.sources) {
    console.log(`${s.status === 'SUCCESS' ? '✔' : '✖'} ${s.label.padEnd(22)} ${String(s.rows).padStart(3)} baris ${s.error ?? ''}`);
    s.warnings.forEach((w) => console.log(`   ⚠ ${w}`));
  }
  console.log(`Status: ${res.status} · ${res.durationMs} ms · sumber: ${res.gateway}`);
  await app.close();
  process.exit(res.status === 'FAILED' ? 1 : 0);
})();
