import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  UpdateOrganizationSettingsSchema,
  type UpdateOrganizationSettings,
} from '@commerce/contracts';
import { RequirePermission } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { IntegrationsService } from './integrations.service';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly integrations: IntegrationsService,
  ) {}

  @Get('integrations')
  @RequirePermission('settings.organization.manage')
  integrationList() {
    return this.integrations.list();
  }

  @Get('organization')
  @RequirePermission('settings.organization.manage')
  organization() {
    return this.settings.getOrganization();
  }

  @Patch('organization')
  @RequirePermission('settings.organization.manage')
  updateOrganization(
    @Body(new ZodPipe(UpdateOrganizationSettingsSchema)) body: UpdateOrganizationSettings,
  ) {
    return this.settings.updateOrganization(body);
  }
}
