import { Inject, Injectable } from '@nestjs/common';
import type { IntegrationsDto } from '@commerce/contracts';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { TenantDb } from '../../core/db/tenant-db';

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

/**
 * Estado de las integraciones (02 §11) sin exponer secretos: sólo si están configuradas, el entorno
 * y datos no sensibles. Las del ecosistema Veltrix (CRM, Projects, Desk, Flow) se activan al registrar sus clientes (E9).
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(ENV) private readonly env: Env,
  ) {}

  list(): Promise<IntegrationsDto> {
    return this.tenantDb.run(async (tx) => {
      const [fiscal, providers, clients] = await Promise.all([
        tx.fiscalSettings.findFirst({
          select: {
            enabled: true,
            environment: true,
            cuit: true,
            certificate: true,
            certificateExpiresAt: true,
          },
        }),
        tx.paymentProvider.findMany({ select: { isActive: true, integration: true } }),
        tx.integrationClient.findMany({
          where: { status: 'active' },
          select: { product: true, lastUsedAt: true, _count: { select: { webhooks: true } } },
        }),
      ]);
      const active = providers.filter((p) => p.isActive);
      const items: IntegrationsDto['items'] = [
        {
          id: 'platform',
          status: this.env.PLATFORM_ADAPTER === 'veltrix' ? 'active' : 'simulated',
          detail: { adapter: this.env.PLATFORM_ADAPTER, issuer: hostOf(this.env.OIDC_ISSUER) },
          href: null,
        },
        {
          id: 'arca',
          status: !fiscal?.enabled
            ? 'not_configured'
            : fiscal.environment === 'simulated'
              ? 'simulated'
              : 'active',
          detail: {
            environment: fiscal?.environment ?? null,
            cuit: !!fiscal?.cuit,
            certificate: !!fiscal?.certificate,
            certificateExpiresOn: fiscal?.certificateExpiresAt?.toISOString().slice(0, 10) ?? null,
          },
          href: '/sales/fiscal',
        },
        {
          id: 'payment_providers',
          status: active.length ? 'active' : 'not_configured',
          detail: {
            providers: active.length,
            integrations: [...new Set(active.map((p) => p.integration))].join(', ') || null,
          },
          href: '/payments/providers',
        },
        {
          id: 'mail',
          status: 'active',
          detail: { host: hostOf(this.env.SMTP_URL) },
          href: null,
        },
        {
          id: 'storage',
          status: 'active',
          detail: { host: hostOf(this.env.S3_ENDPOINT), bucket: this.env.S3_BUCKET },
          href: null,
        },
        ...(['crm', 'projects', 'desk', 'flow'] as const).map((id) => {
          const mine = clients.filter((c) => c.product === id);
          const used = mine
            .map((c) => c.lastUsedAt?.getTime() ?? 0)
            .reduce((a, b) => Math.max(a, b), 0);
          return {
            id,
            status: mine.length ? ('active' as const) : ('not_configured' as const),
            detail: {
              clients: mine.length,
              webhooks: mine.reduce((n, c) => n + c._count.webhooks, 0),
              lastUsedAt: used ? new Date(used).toISOString() : null,
            },
            href: '/settings/integrations?tab=clients',
          };
        }),
      ];
      return { items };
    });
  }
}
