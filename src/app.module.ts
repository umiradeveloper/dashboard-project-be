import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  BusdevController,
  DashboardController,
  HealthController,
  PartnersController,
  RekapController,
  SyncController,
} from './app.controllers';
import { BusdevService } from './busdev/busdev.service';
import { DashboardService } from './dashboard/dashboard.service';
import { PartnersService } from './partners/partners.service';
import { PrismaModule } from './prisma/prisma.service';
import { GoogleSheetsGateway } from './sheets/google-sheets.gateway';
import { SHEETS_GATEWAY, SheetsGateway } from './sheets/sheets.gateway';
import { XlsxSheetsGateway } from './sheets/xlsx.gateway';
import { SyncService } from './sync/sync.service';

export function createGateway(env = process.env): SheetsGateway {
  if ((env.SHEETS_SOURCE || 'google') === 'xlsx') return new XlsxSheetsGateway();
  return new GoogleSheetsGateway({
    clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    privateKey: env.GOOGLE_PRIVATE_KEY,
    keyFile: env.GOOGLE_APPLICATION_CREDENTIALS || undefined,
  });
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule],
  controllers: [HealthController, DashboardController, BusdevController, RekapController, PartnersController, SyncController],
  providers: [
    BusdevService,
    PartnersService,
    DashboardService,
    SyncService,
    { provide: SHEETS_GATEWAY, useFactory: () => createGateway() },
  ],
})
export class AppModule {}
