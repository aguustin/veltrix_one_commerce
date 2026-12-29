import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CreateIntegrationClientSchema,
  CreateWebhookSchema,
  EventsQuerySchema,
  ReplayWebhookSchema,
  UpdateIntegrationClientSchema,
  UpdateWebhookSchema,
  WebhookDeliveryQuerySchema,
  type CreateIntegrationClient,
  type CreateWebhook,
  type ReplayWebhook,
  type UpdateIntegrationClient,
  type UpdateWebhook,
} from '@commerce/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import { TenantDb } from '../../core/db/tenant-db';
import { ZodPipe } from '../../core/validation/zod.pipe';

import { planUsage } from '../../core/entitlements/plan-limits';
import { EventsConsoleService } from './events-console.service';
import { IntegrationClientsService } from './integration-clients.service';
import { WebhooksService } from './webhooks.service';

/** Los ids son UUID v7: ParseUUIDPipe sólo acepta v1–v5. */
const Id = new ZodPipe(z.string().uuid());

/** Administración > Integraciones: clientes, webhooks, consola de eventos y plan. */
@Controller('settings/integrations')
@RequirePermission('settings.organization.manage')
export class IntegrationsAdminController {
  constructor(
    private readonly clients: IntegrationClientsService,
    private readonly webhooks: WebhooksService,
    private readonly console: EventsConsoleService,
    private readonly tenantDb: TenantDb,
  ) {}

  // ── Clientes ──
  @Get('clients')
  listClients() {
    return this.clients.list();
  }

  @Post('clients')
  createClient(@Body(new ZodPipe(CreateIntegrationClientSchema)) body: CreateIntegrationClient) {
    return this.clients.create(body);
  }

  @Patch('clients/:id')
  updateClient(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateIntegrationClientSchema)) body: UpdateIntegrationClient,
  ) {
    return this.clients.update(id, body);
  }

  @Post('clients/:id/revoke')
  revokeClient(@Param('id', Id) id: string) {
    return this.clients.revoke(id);
  }

  // ── Webhooks ──
  @Get('webhooks')
  listWebhooks() {
    return this.webhooks.list();
  }

  @Post('webhooks')
  createWebhook(@Body(new ZodPipe(CreateWebhookSchema)) body: CreateWebhook) {
    return this.webhooks.create(body);
  }

  @Patch('webhooks/:id')
  updateWebhook(
    @Param('id', Id) id: string,
    @Body(new ZodPipe(UpdateWebhookSchema)) body: UpdateWebhook,
  ) {
    return this.webhooks.update(id, body);
  }

  @Delete('webhooks/:id')
  @HttpCode(204)
  removeWebhook(@Param('id', Id) id: string) {
    return this.webhooks.remove(id);
  }

  @Post('webhooks/:id/rotate-secret')
  rotate(@Param('id', Id) id: string) {
    return this.webhooks.rotateSecret(id);
  }

  @Post('webhooks/:id/ping')
  ping(@Param('id', Id) id: string) {
    return this.webhooks.ping(id);
  }

  @Post('webhooks/:id/replay')
  replay(@Param('id', Id) id: string, @Body(new ZodPipe(ReplayWebhookSchema)) body: ReplayWebhook) {
    return this.webhooks.replay(id, new Date(body.from));
  }

  @Get('webhooks/:id/deliveries')
  deliveries(
    @Param('id', Id) id: string,
    @Query(new ZodPipe(WebhookDeliveryQuerySchema))
    query: z.infer<typeof WebhookDeliveryQuerySchema>,
  ) {
    return this.webhooks.deliveries(id, query);
  }

  @Post('webhooks/:id/deliveries/:deliveryId/redeliver')
  redeliver(@Param('id', Id) id: string, @Param('deliveryId', Id) deliveryId: string) {
    return this.webhooks.redeliver(id, deliveryId);
  }

  // ── Consola de eventos ──
  @Get('events')
  events(@Query(new ZodPipe(EventsQuerySchema)) query: z.infer<typeof EventsQuerySchema>) {
    return this.console.overview(query.correlationId || undefined);
  }

  @Post('events/jobs/:jobId/retry')
  @HttpCode(204)
  retryJob(@Param('jobId') jobId: string) {
    return this.console.retryJob(z.string().min(1).max(300).parse(jobId));
  }

  @Post('events/platform/:eventId/retry')
  @HttpCode(204)
  retryPlatform(@Param('eventId') eventId: string) {
    return this.console.retryPlatformEvent(z.string().min(1).max(200).parse(eventId));
  }

  // ── Plan y uso (C04) ──
  @Get('plan')
  plan() {
    return this.tenantDb.run((tx) => planUsage(tx));
  }
}
