import { Injectable } from '@nestjs/common';
import {
  BusinessType,
  DomainEventType,
  ErrorCode,
  SalesChannel,
  type OrganizationSettings,
  type UpdateOrganizationSettings,
} from '@commerce/contracts';
import type { Prisma } from '@commerce/db';
import { isValidTimeZone, resolveLocale } from '@commerce/i18n';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { Outbox } from '../../core/outbox/outbox';
import { AuditService, diff } from '../audit/audit.service';

type Fields = Record<string, unknown>;

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const invalid = (path: string, code: string) =>
  new AppError(ErrorCode.validationFailed, undefined, [{ path, code }]);

/**
 * Configuración general de la organización y onboarding (01 §6, 02 §11). Los datos de identidad
 * (nombre, estado) son de la plataforma y aquí son de solo lectura.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  getOrganization(): Promise<OrganizationSettings> {
    return this.tenantDb.run((tx) => this.read(tx));
  }

  updateOrganization(input: UpdateOrganizationSettings): Promise<OrganizationSettings> {
    const { version, completeOnboarding, ...fields } = input;
    if (fields.timezone && !isValidTimeZone(fields.timezone)) {
      throw invalid('timezone', 'invalid_timezone');
    }
    if (fields.baseCurrency && !CURRENCIES.has(fields.baseCurrency)) {
      throw invalid('baseCurrency', 'invalid_currency');
    }
    return this.tenantDb.run(async (tx) => {
      // Serializa los cambios de configuración de la organización.
      await tx.$queryRaw`SELECT 1 FROM org_settings
        WHERE organization_id = ${currentOrganizationId()}::uuid FOR UPDATE`;
      const before = await this.read(tx);
      if (before.version !== version) throw new AppError(ErrorCode.versionConflict);
      if (
        fields.baseCurrency &&
        fields.baseCurrency !== before.baseCurrency &&
        before.baseCurrencyLocked
      ) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'baseCurrency', code: 'base_currency_locked' },
        ]);
      }
      const changes = diff<Fields>(before, fields);
      const completes = completeOnboarding && !before.onboardingCompletedAt;
      if (Object.keys(changes).length === 0 && !completes) return before;
      await tx.orgSettings.update({
        where: { organizationId: currentOrganizationId() },
        data: {
          ...fields,
          ...(completes ? { onboardingCompletedAt: new Date() } : {}),
          version: { increment: 1 },
        },
      });
      await this.record(
        tx,
        completes ? 'organization.onboarding_completed' : 'organization.settings_updated',
        changes,
      );
      return this.read(tx);
    });
  }

  private async read(tx: Tx): Promise<OrganizationSettings> {
    const org = await tx.organizationRef.findFirstOrThrow({ include: { settings: true } });
    if (!org.settings) throw new AppError(ErrorCode.organizationUnavailable);
    const s = org.settings;
    const businessType = BusinessType.safeParse(s.businessType);
    return {
      name: org.name,
      baseCurrency: s.baseCurrency,
      // Las etapas con operaciones monetarias bloquean la moneda base al registrar la primera.
      baseCurrencyLocked: false,
      defaultLocale: resolveLocale(s.defaultLocale),
      timezone: s.timezone,
      fiscalYearStartMonth: s.fiscalYearStartMonth,
      weekStart: s.weekStart,
      businessType: businessType.success ? businessType.data : null,
      salesChannels: s.salesChannels.filter(
        (c) => SalesChannel.safeParse(c).success,
      ) as OrganizationSettings['salesChannels'],
      onboardingCompletedAt: s.onboardingCompletedAt?.toISOString() ?? null,
      version: s.version,
    };
  }

  private async record(tx: Tx, action: string, changes: Prisma.InputJsonObject): Promise<void> {
    const entityId = currentOrganizationId();
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'settings',
      entityId,
      changes,
    });
    await this.outbox.record(tx, {
      eventType: DomainEventType.settingsUpdated,
      entityType: 'settings',
      entityId,
      payload: { action },
    });
  }
}
