import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../../core/auth/access.decorators';
import { SetupService } from './setup.service';

@Controller('settings/setup')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  /** Primeros pasos: lo ve quien administra la organización. */
  @Get()
  @RequirePermission('settings.organization.manage')
  progress() {
    return this.setup.progress();
  }
}
