import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { IntegrationsService } from './integrations.service';
import { PreferencesService } from './preferences.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [AuditModule],
  controllers: [SettingsController],
  providers: [PreferencesService, SettingsService, IntegrationsService],
  exports: [PreferencesService],
})
export class SettingsModule {}
