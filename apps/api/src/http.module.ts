import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ENV } from './core/config/config.module';
import type { Env } from './core/config/env';
import { CoreModule } from './core/core.module';
import { HealthController } from './core/health/health.controller';
import { loggerParams } from './core/logging/logging';
import { OpenApiController } from './core/openapi/openapi.controller';
import { AccessGuard } from './modules/access/access.guard';
import { AccessModule } from './modules/access/access.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { AuditModule } from './modules/audit/audit.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { FinanceModule } from './modules/finance/finance.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { AuthGuard } from './modules/platform/auth/auth.guard';
import { PlatformModule } from './modules/platform/platform.module';
import { PurchasingModule } from './modules/purchasing/purchasing.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StructureModule } from './modules/structure/structure.module';

/** Módulos de dominio comunes a ambos entrypoints. */
export const DOMAIN_MODULES = [
  AuditModule,
  AccessModule,
  PlatformModule,
  SettingsModule,
  StructureModule,
  AuditLogModule,
  CatalogModule,
  InventoryModule,
  FinanceModule,
  PurchasingModule,
];

@Module({
  imports: [
    CoreModule,
    LoggerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => loggerParams(env) }),
    ...DOMAIN_MODULES,
  ],
  controllers: [HealthController, OpenApiController],
  // El orden importa: primero autenticación (organización y miembro), después autorización.
  providers: [
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useExisting: AccessGuard },
  ],
})
export class HttpModule {}
