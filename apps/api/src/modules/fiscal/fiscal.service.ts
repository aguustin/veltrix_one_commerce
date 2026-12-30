import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  DomainEventType,
  type CreatePointOfSale,
  type FiscalDocumentDto,
  type FiscalDocumentPage,
  type FiscalDocumentQuery,
  type FiscalMissing,
  type FiscalRef,
  type FiscalSettingsDto,
  type FiscalTestResult,
  type IvaRate,
  type TaxCondition,
  type UpdateFiscalSettings,
  type UpdatePointOfSale,
  type UploadCertificate,
} from '@commerce/contracts';
import { Prisma } from '@commerce/db';
import {
  ARCA_RECEIVER_CONDITION,
  fiscalBreakdown,
  fiscalLetter,
  fiscalTypeCode,
  newId,
} from '@commerce/shared';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, type Tx } from '../../core/db/prisma.service';
import { keyset } from '../../core/db/keyset';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { Outbox } from '../../core/outbox/outbox';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService, type AccessContext } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import {
  assertVersion,
  branchRefs,
  conflict,
  D,
  day,
  invalid,
  notFound,
  scopeFilter,
  today,
  within,
} from '../ops/ops-common';
import { ArcaFiscalAdapter } from './arca.adapter';
import { certificateInfo } from './cms';
import {
  FiscalUnavailableError,
  type FiscalAdapter,
  type FiscalCredentials,
  type FiscalVoucher,
} from './fiscal.port';
import { SecretBox } from '../../core/security/secret-box';
import { SimulatedFiscalAdapter } from './simulated.adapter';

type DocRow = Prisma.FiscalDocumentGetPayload<object>;
type SettingsRow = Prisma.FiscalSettingsGetPayload<object>;

const RETRY_ALL_JOB = 'fiscal.retry-pending-all';
const RETRY_ORG_JOB = 'fiscal.retry-pending';
const MAX_ATTEMPTS = 50;

/** Código de documento de ARCA. */
const DOC_TYPE: Record<string, number> = { cuit: 80, cuil: 86, dni: 96, passport: 94, other: 99 };

export interface FiscalReceiver {
  docType: string | null;
  docNumber: string | null;
  name: string | null;
  taxCondition: TaxCondition | null;
}

export interface FiscalRequest {
  sourceType: 'sale' | 'sale_return';
  sourceId: string;
  branchId: string;
  kind: 'invoice' | 'credit_note';
  receiver: FiscalReceiver;
  currency: string;
  lines: { ivaRate: IvaRate | null; net: string; tax: string }[];
  /** Nota de crédito: el comprobante de la venta. */
  associatedId?: string | null;
}

/**
 * Facturación electrónica (P02). Ventas pide el comprobante dentro de su transacción (queda
 * pendiente) y después se autoriza: al momento si ARCA responde; si no, queda en contingencia y
 * el worker lo reintenta. Por punto de venta y tipo los comprobantes se autorizan en orden, uno a
 * la vez, con el número siguiente al último que informa ARCA.
 */
@Injectable()
export class FiscalService implements OnModuleInit {
  private readonly logger = new Logger(FiscalService.name);
  private readonly box: SecretBox;

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
    private readonly queues: QueueService,
    private readonly systemDb: SystemDb,
    @Inject(ENV) env: Env,
  ) {
    this.box = new SecretBox(env.FISCAL_SECRET_KEY, env.FISCAL_SECRET_KEY_PREVIOUS);
  }

  onModuleInit(): void {
    this.scheduler.register({
      id: 'fiscal-retry-pending',
      queue: QueueName.scheduled,
      jobName: RETRY_ALL_JOB,
      everyMs: 60_000,
    });
    this.jobs.register(QueueName.scheduled, RETRY_ALL_JOB, async () => {
      const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
      await this.queues
        .get(QueueName.scheduled)
        .addBulk(orgs.map((o) => ({ name: RETRY_ORG_JOB, data: { organizationId: o.id } })));
      return { organizations: orgs.length };
    });
    this.jobs.register(QueueName.scheduled, RETRY_ORG_JOB, (job) => {
      const { organizationId } = job.data as { organizationId: string };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.retryPending(organizationId),
      );
    });
  }

  // ── Configuración ────────────────────────────────────────────
  settings(): Promise<FiscalSettingsDto> {
    return this.tenantDb.run((tx) => this.settingsOf(tx));
  }

  private async settingsOf(tx: Tx): Promise<FiscalSettingsDto> {
    const s = await tx.fiscalSettings.findFirst();
    const points = await tx.fiscalPointOfSale.findMany({ orderBy: { number: 'asc' } });
    const branches = await branchRefs(
      tx,
      points.map((p) => p.branchId),
    );
    let subject: string | null = null;
    if (s?.certificate) {
      try {
        subject = certificateInfo(this.box.open(s.certificate)).subject;
      } catch {
        subject = null;
      }
    }
    const missing = this.missing(s, points.length > 0);
    return {
      enabled: s?.enabled ?? false,
      environment: s?.environment ?? 'simulated',
      cuit: s?.cuit ?? null,
      legalName: s?.legalName ?? null,
      taxCondition: s?.taxCondition ?? null,
      grossIncome: s?.grossIncome ?? null,
      activityStart: day(s?.activityStart),
      address: s?.address ?? null,
      anonymousLimit: s?.anonymousLimit?.toFixed(2) ?? null,
      certificate: {
        uploaded: !!s?.certificate,
        subject,
        expiresAt: s?.certificateExpiresAt?.toISOString() ?? null,
      },
      pointsOfSale: points.map((p) => ({
        id: p.id,
        branch: branches.get(p.branchId) ?? { id: p.branchId, name: '—' },
        number: p.number,
        isActive: p.isActive,
        version: p.version,
      })),
      ready: missing.length === 0,
      missing,
      version: s?.version ?? 1,
    };
  }

  private missing(s: SettingsRow | null, hasPoint: boolean): FiscalMissing[] {
    const out: FiscalMissing[] = [];
    if (!s?.cuit) out.push('cuit');
    if (!s?.legalName) out.push('legal_name');
    if (!s?.taxCondition) out.push('tax_condition');
    if (s?.environment && s.environment !== 'simulated') {
      if (!s.certificate || !s.privateKey) out.push('certificate');
      else if (s.certificateExpiresAt && s.certificateExpiresAt < new Date())
        out.push('certificate_expired');
    }
    if (!hasPoint) out.push('point_of_sale');
    return out;
  }

  updateSettings(input: UpdateFiscalSettings): Promise<FiscalSettingsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const current = await tx.fiscalSettings.findFirst();
      assertVersion(current?.version ?? 1, input.version);
      const { version: _v, activityStart, ...fields } = input;
      const data = {
        ...fields,
        ...(activityStart !== undefined
          ? { activityStart: activityStart ? new Date(`${activityStart}T00:00:00Z`) : null }
          : {}),
        // Un ticket de acceso sirve sólo para el entorno y el CUIT con que se obtuvo.
        ...(input.environment !== undefined || input.cuit !== undefined
          ? { accessTicket: null, accessTicketExpiresAt: null }
          : {}),
        updatedBy: ctx.memberId,
      };
      if (current) {
        await tx.fiscalSettings.update({
          where: { organizationId: current.organizationId },
          data: { ...data, version: { increment: 1 } },
        });
      } else {
        await tx.fiscalSettings.create({
          data: { organizationId: currentOrganizationId(), ...data },
        });
      }
      await this.record(tx, 'fiscal.settings_updated', DomainEventType.fiscalSettingsUpdated, {
        fields: Object.keys(fields).concat(activityStart !== undefined ? ['activityStart'] : []),
        environment: input.environment ?? current?.environment ?? 'simulated',
      });
      return this.settingsOf(tx);
    });
  }

  uploadCertificate(input: UploadCertificate): Promise<FiscalSettingsDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      let info: { subject: string; expiresAt: Date };
      try {
        info = certificateInfo(input.certificate, input.privateKey);
      } catch (error) {
        throw invalid(
          'certificate',
          (error as Error).message === 'key_mismatch' ? 'key_mismatch' : 'invalid_certificate',
        );
      }
      const data = {
        certificate: this.box.seal(input.certificate),
        privateKey: this.box.seal(input.privateKey),
        certificateExpiresAt: info.expiresAt,
        accessTicket: null,
        accessTicketExpiresAt: null,
        updatedBy: ctx.memberId,
      };
      const current = await tx.fiscalSettings.findFirst();
      if (current) {
        await tx.fiscalSettings.update({
          where: { organizationId: current.organizationId },
          data: { ...data, version: { increment: 1 } },
        });
      } else {
        await tx.fiscalSettings.create({
          data: { organizationId: currentOrganizationId(), ...data },
        });
      }
      // Nunca se audita el certificado ni la clave: sólo que se reemplazaron.
      await this.record(tx, 'fiscal.certificate_uploaded', DomainEventType.fiscalSettingsUpdated, {
        subject: info.subject,
        expiresAt: info.expiresAt.toISOString(),
      });
      return this.settingsOf(tx);
    });
  }

  createPointOfSale(input: CreatePointOfSale): Promise<FiscalSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
      if (!branch) throw invalid('branchId', 'not_found');
      if (await tx.fiscalPointOfSale.findFirst({ where: { number: input.number } })) {
        throw conflict('number', 'duplicate');
      }
      if (
        await tx.fiscalPointOfSale.findFirst({ where: { branchId: branch.id, isActive: true } })
      ) {
        throw conflict('branchId', 'branch_has_point');
      }
      await tx.fiscalPointOfSale.create({
        data: {
          id: newId(),
          organizationId: currentOrganizationId(),
          branchId: branch.id,
          number: input.number,
        },
      });
      await this.record(tx, 'fiscal.point_of_sale_created', DomainEventType.fiscalSettingsUpdated, {
        branchId: branch.id,
        number: input.number,
      });
      return this.settingsOf(tx);
    });
  }

  updatePointOfSale(id: string, input: UpdatePointOfSale): Promise<FiscalSettingsDto> {
    return this.tenantDb.run(async (tx) => {
      const p = await tx.fiscalPointOfSale.findUnique({ where: { id } });
      if (!p) throw notFound();
      assertVersion(p.version, input.version);
      if (input.isActive) {
        const other = await tx.fiscalPointOfSale.findFirst({
          where: { branchId: p.branchId, isActive: true, id: { not: id } },
        });
        if (other) throw conflict('isActive', 'branch_has_point');
      }
      await tx.fiscalPointOfSale.update({
        where: { id },
        data: { isActive: input.isActive, version: { increment: 1 } },
      });
      await this.record(tx, 'fiscal.point_of_sale_updated', DomainEventType.fiscalSettingsUpdated, {
        number: p.number,
        isActive: input.isActive,
      });
      return this.settingsOf(tx);
    });
  }

  /** Prueba la conexión: autentica y consulta el último número de cada tipo habilitado. */
  test(): Promise<FiscalTestResult> {
    return this.tenantDb.run(
      async (tx) => {
        const s = await tx.fiscalSettings.findFirst();
        const environment = s?.environment ?? 'simulated';
        const points = await tx.fiscalPointOfSale.findMany({ where: { isActive: true } });
        if (!s?.cuit || !s.taxCondition) {
          return { ok: false, environment, message: 'incomplete_settings', lastNumbers: [] };
        }
        try {
          const adapter = this.adapter(tx, environment);
          const credentials = await this.credentials(tx, s, adapter);
          const letters =
            s.taxCondition === 'registered' ? (['A', 'B'] as const) : (['C'] as const);
          const lastNumbers = [];
          for (const p of points) {
            for (const letter of letters) {
              const typeCode = fiscalTypeCode(letter, 'invoice');
              lastNumbers.push({
                pointOfSale: p.number,
                typeCode,
                number: await adapter.lastNumber(credentials, p.number, typeCode),
              });
            }
          }
          return { ok: true, environment, message: null, lastNumbers };
        } catch (error) {
          return { ok: false, environment, message: (error as Error).message, lastNumbers: [] };
        }
      },
      { timeoutMs: 60_000 },
    );
  }

  // ── Por contrato (Ventas) ────────────────────────────────────
  /** Valida que se pueda emitir y registra el comprobante pendiente. */
  async request(tx: Tx, req: FiscalRequest): Promise<DocRow> {
    const s = await tx.fiscalSettings.findFirst();
    if (!s?.enabled) throw invalid('invoice', 'fiscal_disabled');
    const point = await tx.fiscalPointOfSale.findFirst({
      where: { branchId: req.branchId, isActive: true },
    });
    const missing = this.missing(s, !!point);
    if (missing.length) throw invalid('invoice', `fiscal_${missing[0]}`);
    if (req.currency !== 'ARS') throw invalid('invoice', 'fiscal_currency');
    const existing = await tx.fiscalDocument.findFirst({
      where: { sourceType: req.sourceType, sourceId: req.sourceId },
    });
    if (existing) return existing;

    let letter: 'A' | 'B' | 'C';
    let associated: DocRow | null = null;
    if (req.kind === 'credit_note') {
      associated = req.associatedId
        ? await tx.fiscalDocument.findUnique({ where: { id: req.associatedId } })
        : null;
      if (!associated) throw invalid('invoice', 'fiscal_no_invoice');
      letter = associated.letter as 'A' | 'B' | 'C';
    } else {
      letter = fiscalLetter(s.taxCondition!, req.receiver.taxCondition);
    }
    const receiverCondition = req.receiver.taxCondition ?? 'final_consumer';
    const docType =
      req.receiver.docType && req.receiver.docNumber ? (DOC_TYPE[req.receiver.docType] ?? 99) : 99;
    const docNumber = docType === 99 ? '0' : req.receiver.docNumber!;
    if (letter === 'A' && docType !== 80) throw invalid('customerId', 'fiscal_cuit_required');
    const breakdown = fiscalBreakdown(req.lines, letter);
    if (
      docType === 99 &&
      s.anonymousLimit &&
      new D(breakdown.total).gte(s.anonymousLimit) &&
      req.kind === 'invoice'
    ) {
      throw invalid('customerId', 'fiscal_identification_required');
    }
    const id = newId();
    return tx.fiscalDocument.create({
      data: {
        id,
        organizationId: currentOrganizationId(),
        sourceType: req.sourceType,
        sourceId: req.sourceId,
        branchId: req.branchId,
        environment: s.environment,
        kind: req.kind,
        letter,
        typeCode: fiscalTypeCode(letter, req.kind),
        pointOfSale: point!.number,
        status: 'pending',
        issuedOn: new Date(`${today()}T00:00:00Z`),
        receiver: {
          docType,
          docNumber,
          name: req.receiver.name,
          taxCondition: receiverCondition,
        },
        currency: req.currency,
        netTaxed: breakdown.netTaxed,
        netUntaxed: breakdown.netUntaxed,
        exempt: breakdown.exempt,
        taxTotal: breakdown.taxTotal,
        total: breakdown.total,
        taxes: breakdown.taxes,
        associatedId: associated?.id ?? null,
        nextAttemptAt: new Date(),
        createdBy: requestContext.get()?.actorId ?? null,
      },
    });
  }

  /** Comprobante de una operación, para su detalle. */
  async refFor(tx: Tx, sourceType: string, sourceId: string): Promise<FiscalRef | null> {
    const d = await tx.fiscalDocument.findFirst({ where: { sourceType, sourceId } });
    return d ? this.ref(d) : null;
  }

  async refsFor(tx: Tx, sourceType: string, ids: string[]): Promise<Map<string, DocRow>> {
    const rows = ids.length
      ? await tx.fiscalDocument.findMany({ where: { sourceType, sourceId: { in: ids } } })
      : [];
    return new Map(rows.map((r) => [r.sourceId, r]));
  }

  ref(d: DocRow): FiscalRef {
    return {
      id: d.id,
      kind: d.kind,
      letter: d.letter,
      typeCode: d.typeCode,
      pointOfSale: d.pointOfSale,
      number: d.number,
      status: d.status,
      cae: d.cae,
      caeDueOn: day(d.caeDueOn),
      lastError: d.lastError,
      environment: d.environment,
    };
  }

  /**
   * Intenta autorizar sin lanzar: lo usa Ventas después de confirmar, para mostrar el CAE en el
   * ticket si ARCA responde a tiempo. Si no, queda pendiente para el worker.
   */
  async tryAuthorize(id: string): Promise<void> {
    try {
      await this.process(id);
    } catch (error) {
      this.logger.warn({ id, error: (error as Error).message }, 'Comprobante pendiente');
    }
  }

  // ── Autorización ─────────────────────────────────────────────
  private async retryPending(organizationId: string): Promise<{ processed: number }> {
    const due = await this.tenantDb.run(
      (tx) =>
        tx.fiscalDocument.findMany({
          where: {
            status: 'pending',
            nextAttemptAt: { lte: new Date() },
            attempts: { lt: MAX_ATTEMPTS },
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
          take: 100,
        }),
      { organizationId },
    );
    for (const d of due) {
      try {
        await this.process(d.id, organizationId);
      } catch (error) {
        this.logger.warn({ id: d.id, error: (error as Error).message }, 'Reintento fallido');
      }
    }
    return { processed: due.length };
  }

  /** Reintento manual (también de un rechazado, tras corregir la configuración). */
  retry(id: string): Promise<FiscalDocumentDto> {
    const ctx = this.access.current();
    return (async () => {
      await this.tenantDb.run(async (tx) => {
        const d = await tx.fiscalDocument.findUnique({ where: { id } });
        if (!d) throw notFound();
        this.assertRetry(ctx, d);
        await tx.fiscalDocument.update({
          where: { id },
          data: { status: 'pending', nextAttemptAt: new Date(), version: { increment: 1 } },
        });
      });
      await this.tryAuthorize(id);
      return this.detail(id);
    })();
  }

  private assertRetry(ctx: AccessContext, d: DocRow) {
    if (!within(ctx, 'sales.create', { branchId: d.branchId, ownerId: d.createdBy })) {
      throw notFound();
    }
    if (d.status === 'authorized') throw conflict('status', 'already_authorized');
  }

  private async process(id: string, organizationId?: string): Promise<void> {
    await this.tenantDb.run(
      async (tx) => {
        await tx.$executeRaw`SELECT id FROM fiscal_document WHERE id = ${id}::uuid FOR UPDATE`;
        const doc = await tx.fiscalDocument.findUnique({ where: { id } });
        if (!doc || doc.status !== 'pending') return;
        // Por punto de venta y tipo, uno a la vez y en orden de creación.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal:${doc.environment}:${doc.pointOfSale}:${doc.typeCode}`}, 0))`;
        const older = await tx.fiscalDocument.findFirst({
          where: {
            status: 'pending',
            environment: doc.environment,
            pointOfSale: doc.pointOfSale,
            typeCode: doc.typeCode,
            createdAt: { lt: doc.createdAt },
            id: { not: doc.id },
          },
        });
        if (older) return;
        let associated: DocRow | null = null;
        if (doc.associatedId) {
          associated = await tx.fiscalDocument.findUnique({ where: { id: doc.associatedId } });
          if (associated?.status !== 'authorized') return;
        }
        const s = await tx.fiscalSettings.findFirst();
        if (!s) return;
        const adapter = this.adapter(tx, doc.environment);
        const issuedOn = today();
        try {
          const credentials = await this.credentials(tx, s, adapter);
          const last = await adapter.lastNumber(credentials, doc.pointOfSale, doc.typeCode);
          const receiver = doc.receiver as {
            docType: number;
            docNumber: string;
            taxCondition: TaxCondition;
          };
          // Un intento anterior sin respuesta pudo haberse autorizado: se concilia con ARCA.
          if (doc.attempts > 0 && last > 0 && doc.environment !== 'simulated') {
            const reg = await adapter.consult(credentials, doc.pointOfSale, doc.typeCode, last);
            const taken = await tx.fiscalDocument.findFirst({
              where: {
                environment: doc.environment,
                pointOfSale: doc.pointOfSale,
                typeCode: doc.typeCode,
                number: last,
              },
            });
            if (
              reg &&
              !taken &&
              new D(reg.total).eq(doc.total) &&
              reg.docNumber === receiver.docNumber
            ) {
              await this.authorized(tx, doc, {
                number: last,
                cae: reg.cae,
                caeDueOn: reg.caeDueOn,
                issuedOn: reg.issuedOn,
                observations: [],
              });
              return;
            }
          }
          const number = last + 1;
          const voucher: FiscalVoucher = {
            pointOfSale: doc.pointOfSale,
            typeCode: doc.typeCode,
            number,
            issuedOn,
            receiver: {
              docType: receiver.docType,
              docNumber: receiver.docNumber,
              ivaConditionId: ARCA_RECEIVER_CONDITION[receiver.taxCondition] ?? 5,
            },
            currency: 'PES',
            exchangeRate: '1',
            total: doc.total.toFixed(2),
            netTaxed: doc.netTaxed.toFixed(2),
            netUntaxed: doc.netUntaxed.toFixed(2),
            exempt: doc.exempt.toFixed(2),
            taxTotal: doc.taxTotal.toFixed(2),
            taxes: (doc.taxes as { arcaId: number; base: string; amount: string }[]).map((t) => ({
              arcaId: t.arcaId,
              base: t.base,
              amount: t.amount,
            })),
            associated: associated
              ? {
                  typeCode: associated.typeCode,
                  pointOfSale: associated.pointOfSale,
                  number: associated.number!,
                  issuedOn: day(associated.issuedOn)!,
                }
              : null,
          };
          const result = await adapter.authorize(credentials, voucher);
          if (result.status === 'authorized') {
            await this.authorized(tx, doc, {
              number,
              cae: result.cae,
              caeDueOn: result.caeDueOn,
              issuedOn,
              observations: result.observations,
            });
          } else {
            const message = result.observations.map((o) => `${o.code} ${o.message}`).join('; ');
            await tx.fiscalDocument.update({
              where: { id: doc.id },
              data: {
                status: 'rejected',
                attempts: { increment: 1 },
                nextAttemptAt: null,
                lastError: message.slice(0, 1000) || 'rejected',
                observations: result.observations as unknown as Prisma.InputJsonValue,
                version: { increment: 1 },
              },
            });
            await this.documentEvent(tx, doc, DomainEventType.fiscalDocumentRejected, {
              observations: result.observations as unknown as Prisma.InputJsonValue,
            });
          }
        } catch (error) {
          // Contingencia (sin respuesta) o configuración a corregir: queda pendiente y se reintenta.
          const minutes = Math.min(2 ** doc.attempts, 60);
          await tx.fiscalDocument.update({
            where: { id: doc.id },
            data: {
              attempts: { increment: 1 },
              nextAttemptAt: new Date(Date.now() + minutes * 60_000),
              lastError: (error as Error).message.slice(0, 1000),
              version: { increment: 1 },
            },
          });
          if (!(error instanceof FiscalUnavailableError)) {
            this.logger.warn(
              { id: doc.id, error: (error as Error).message },
              'Error de facturación',
            );
          }
        }
      },
      { organizationId, timeoutMs: 90_000 },
    );
  }

  private async authorized(
    tx: Tx,
    doc: DocRow,
    r: { number: number; cae: string; caeDueOn: string; issuedOn: string; observations: unknown[] },
  ) {
    await tx.fiscalDocument.update({
      where: { id: doc.id },
      data: {
        status: 'authorized',
        number: r.number,
        cae: r.cae,
        caeDueOn: r.caeDueOn ? new Date(`${r.caeDueOn}T00:00:00Z`) : null,
        issuedOn: new Date(`${r.issuedOn}T00:00:00Z`),
        attempts: { increment: 1 },
        nextAttemptAt: null,
        lastError: null,
        observations: r.observations as Prisma.InputJsonValue,
        authorizedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await this.documentEvent(tx, doc, DomainEventType.fiscalDocumentAuthorized, {
      letter: doc.letter,
      pointOfSale: doc.pointOfSale,
      number: r.number,
      cae: r.cae,
    });
  }

  private adapter(tx: Tx, environment: DocRow['environment']): FiscalAdapter {
    if (environment === 'simulated') {
      return new SimulatedFiscalAdapter(async (pointOfSale, typeCode) => {
        const max = await tx.fiscalDocument.aggregate({
          where: { environment: 'simulated', pointOfSale, typeCode },
          _max: { number: true },
        });
        return max._max.number ?? 0;
      });
    }
    return new ArcaFiscalAdapter(environment);
  }

  /** Credenciales descifradas; renueva el ticket de acceso si venció y lo guarda cifrado. */
  private async credentials(
    tx: Tx,
    s: SettingsRow,
    adapter: FiscalAdapter,
  ): Promise<FiscalCredentials> {
    const credentials: FiscalCredentials = {
      cuit: s.cuit ?? '',
      certificatePem: s.certificate ? this.box.open(s.certificate) : null,
      privateKeyPem: s.privateKey ? this.box.open(s.privateKey) : null,
      ticket:
        s.accessTicket && s.accessTicketExpiresAt
          ? {
              ...(JSON.parse(this.box.open(s.accessTicket)) as { token: string; sign: string }),
              expiresAt: s.accessTicketExpiresAt,
            }
          : null,
    };
    const ticket = await adapter.ticket(credentials);
    if (ticket && ticket !== credentials.ticket) {
      await tx.fiscalSettings.update({
        where: { organizationId: s.organizationId },
        data: {
          accessTicket: this.box.seal(JSON.stringify({ token: ticket.token, sign: ticket.sign })),
          accessTicketExpiresAt: ticket.expiresAt,
        },
      });
    }
    return { ...credentials, ticket };
  }

  // ── Consultas ────────────────────────────────────────────────
  list(query: FiscalDocumentQuery): Promise<FiscalDocumentPage> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const page = keyset(
        [{ field: 'createdAt', dir: 'desc', date: true }],
        query.cursor,
        query.limit,
      );
      const rows = await tx.fiscalDocument.findMany({
        where: {
          AND: [
            scopeFilter(ctx, 'sales.view'),
            query.status ? { status: query.status } : {},
            query.kind ? { kind: query.kind } : {},
            query.branchId ? { branchId: query.branchId } : {},
            query.from ? { issuedOn: { gte: new Date(`${query.from}T00:00:00Z`) } } : {},
            query.to ? { issuedOn: { lte: new Date(`${query.to}T00:00:00Z`) } } : {},
            page.where ?? {},
          ],
        },
        orderBy: page.orderBy,
        take: page.take,
      });
      const result = page.page(rows);
      return { items: await this.dtos(tx, ctx, result.items), nextCursor: result.nextCursor };
    });
  }

  detail(id: string): Promise<FiscalDocumentDto> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const d = await tx.fiscalDocument.findUnique({ where: { id } });
      if (!d || !within(ctx, 'sales.view', { branchId: d.branchId, ownerId: d.createdBy })) {
        throw notFound();
      }
      return (await this.dtos(tx, ctx, [d]))[0]!;
    });
  }

  private async dtos(tx: Tx, ctx: AccessContext, rows: DocRow[]): Promise<FiscalDocumentDto[]> {
    const [branches, assoc, sales, returns] = await Promise.all([
      branchRefs(
        tx,
        rows.map((r) => r.branchId),
      ),
      tx.fiscalDocument.findMany({
        where: { id: { in: rows.map((r) => r.associatedId).filter((x): x is string => !!x) } },
      }),
      tx.sale.findMany({
        where: { id: { in: rows.filter((r) => r.sourceType === 'sale').map((r) => r.sourceId) } },
        select: { id: true, number: true },
      }),
      tx.saleReturn.findMany({
        where: {
          id: { in: rows.filter((r) => r.sourceType === 'sale_return').map((r) => r.sourceId) },
        },
        select: { id: true, number: true },
      }),
    ]);
    const assocBy = new Map(assoc.map((a) => [a.id, a]));
    const numbers = new Map<string, string | null>([
      ...sales.map((s) => [s.id, s.number] as [string, string | null]),
      ...returns.map((r) => [r.id, r.number] as [string, string | null]),
    ]);
    return rows.map((d) => {
      const a = d.associatedId ? assocBy.get(d.associatedId) : null;
      const receiver = d.receiver as {
        docType: number;
        docNumber: string;
        name: string | null;
        taxCondition: TaxCondition | null;
      };
      return {
        id: d.id,
        source: { type: d.sourceType, id: d.sourceId, number: numbers.get(d.sourceId) ?? null },
        branch: branches.get(d.branchId) ?? { id: d.branchId, name: '—' },
        environment: d.environment,
        kind: d.kind,
        letter: d.letter,
        typeCode: d.typeCode,
        pointOfSale: d.pointOfSale,
        number: d.number,
        status: d.status,
        issuedOn: day(d.issuedOn)!,
        receiver,
        currency: d.currency,
        netTaxed: d.netTaxed.toFixed(2),
        netUntaxed: d.netUntaxed.toFixed(2),
        exempt: d.exempt.toFixed(2),
        taxTotal: d.taxTotal.toFixed(2),
        total: d.total.toFixed(2),
        taxes: d.taxes as FiscalDocumentDto['taxes'],
        associated: a
          ? { id: a.id, letter: a.letter, pointOfSale: a.pointOfSale, number: a.number }
          : null,
        cae: d.cae,
        caeDueOn: day(d.caeDueOn),
        attempts: d.attempts,
        nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
        lastError: d.lastError,
        observations: d.observations as FiscalDocumentDto['observations'],
        authorizedAt: d.authorizedAt?.toISOString() ?? null,
        createdAt: d.createdAt.toISOString(),
        can: {
          retry:
            d.status !== 'authorized' &&
            within(ctx, 'sales.create', { branchId: d.branchId, ownerId: d.createdBy }),
        },
        version: d.version,
      };
    });
  }

  private async documentEvent(
    tx: Tx,
    doc: DocRow,
    eventType: DomainEventType,
    context: Prisma.InputJsonObject,
  ) {
    const payload = {
      sourceType: doc.sourceType,
      sourceId: doc.sourceId,
      kind: doc.kind,
      ...context,
    };
    await this.audit.record(tx, {
      category: 'operations',
      action: eventType,
      entityType: 'fiscal_document',
      entityId: doc.id,
      branchId: doc.branchId,
      context: payload,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'fiscal_document',
      entityId: doc.id,
      payload,
    });
  }

  private async record(
    tx: Tx,
    action: string,
    eventType: DomainEventType,
    context: Prisma.InputJsonObject,
  ) {
    await this.audit.record(tx, {
      category: 'administration',
      action,
      entityType: 'fiscal_settings',
      context,
    });
    await this.outbox.record(tx, {
      eventType,
      entityType: 'fiscal_settings',
      entityId: currentOrganizationId(),
      payload: context,
    });
  }
}
