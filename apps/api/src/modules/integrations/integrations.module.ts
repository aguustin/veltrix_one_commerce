import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { SalesModule } from '../sales/sales.module';
import { EventsConsoleService } from './events-console.service';
import { IntegrationApiController } from './integration-api.controller';
import { IntegrationApiService } from './integration-api.service';
import { IntegrationClientsService } from './integration-clients.service';
import { IntegrationsAdminController } from './integrations-admin.controller';
import { WebhookDispatcher } from './webhook-dispatcher';
import { WebhooksService } from './webhooks.service';

/**
 * Integración con el ecosistema Veltrix (Etapa 9, 03 §8–14): clientes de servicio, API v1,
 * webhooks firmados con reintentos y consola de eventos. La autenticación de clientes vive en
 * PlatformModule (IntegrationClientAuth) porque es parte de la identidad; este módulo no depende de
 * platform y le avisa los cambios por IntegrationClientChanges (core).
 */
@Module({
  imports: [AccessModule, AuditModule, CustomersModule, SalesModule],
  controllers: [IntegrationApiController, IntegrationsAdminController],
  providers: [
    IntegrationClientsService,
    WebhookDispatcher,
    WebhooksService,
    EventsConsoleService,
    IntegrationApiService,
  ],
})
export class IntegrationsModule {}
