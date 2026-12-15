import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import {
  AuthController,
  BusdevController,
  DashboardController,
  HealthController,
  PartnersController,
  RecapController,
  RekapController,
  SyncController,
  UsersController,
} from './app.controllers';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { UsersService } from './users/users.service';
import { BusdevService } from './busdev/busdev.service';
import { DashboardService } from './dashboard/dashboard.service';
import { PartnersService } from './partners/partners.service';
import { PrismaModule } from './prisma/prisma.service';
import { RecapService } from './recap/recap.service';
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
  controllers: [AuthController, UsersController, HealthController, DashboardController, BusdevController, RekapController, RecapController, PartnersController, SyncController],
  providers: [
    AuthService,
    UsersService,
    { provide: APP_GUARD, useClass: AuthGuard },
    BusdevService,
    PartnersService,
    RecapService,
    DashboardService,
    SyncService,
    { provide: SHEETS_GATEWAY, useFactory: () => createGateway() },
  ],
})
export class AppModule {}

//test
