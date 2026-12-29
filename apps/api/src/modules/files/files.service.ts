import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  ErrorCode,
  type CreateFile,
  type FileDto,
  type FileOwnerType,
  type FileUpload,
  type PermissionKey,
} from '@commerce/contracts';
import type { FileObject } from '@commerce/db';
import { newId, type Clock } from '@commerce/shared';
import type { Job } from 'bullmq';
import { CLOCK } from '../../core/clock/clock';
import { requestContext } from '../../core/context/request-context';
import { currentOrganizationId, onCommit, type Tx } from '../../core/db/prisma.service';
import { SystemDb } from '../../core/db/system-db';
import { TenantDb } from '../../core/db/tenant-db';
import { AppError } from '../../core/errors/app-error';
import { JobRegistry } from '../../core/queue/job-registry';
import { QueueService } from '../../core/queue/queue.service';
import { jobId, QueueName } from '../../core/queue/queues';
import { Scheduler } from '../../core/queue/scheduler';
import { AccessService, type AccessContext } from '../access/access.service';
import type { RecordAccess } from '../access/evaluate';
import { AuditService } from '../audit/audit.service';
import { memberOf, memberRefs } from '../inventory/inventory-common';
import { Notifier } from '../notifications/notifier';
import { FILE_SCANNER, OBJECT_STORAGE, type FileScanner, type ObjectStorage } from './storage';

const SCAN_JOB = 'files.scan';
const MAINTENANCE_JOB = 'files.maintenance';
/** Adjuntos por registro: suficiente para comprobantes, evita usarlo como repositorio. */
const MAX_PER_OWNER = 20;

interface OwnerRule {
  view: PermissionKey;
  manage: PermissionKey;
  load(tx: Tx, id: string): Promise<RecordAccess | null>;
}

const owned = (r: { branchId: string | null; createdBy: string | null } | null) =>
  r ? { branchId: r.branchId, ownerId: r.createdBy } : null;

/**
 * Cada tipo de dueño hereda los permisos de su registro: quien lo ve, ve sus adjuntos; quien lo
 * edita, los agrega o quita.
 */
const OWNERS: Record<FileOwnerType, OwnerRule> = {
  purchase_invoice: {
    view: 'purchasing.view',
    manage: 'purchasing.manage',
    load: async (tx, id) =>
      owned(
        await tx.purchaseInvoice.findFirst({
          where: { id },
          select: { branchId: true, createdBy: true },
        }),
      ),
  },
  expense: {
    view: 'finance.view',
    manage: 'finance.manage',
    load: async (tx, id) =>
      owned(
        await tx.financeExpense.findFirst({
          where: { id },
          select: { branchId: true, createdBy: true },
        }),
      ),
  },
  sale: {
    view: 'sales.view',
    manage: 'sales.create',
    load: async (tx, id) =>
      owned(
        await tx.sale.findFirst({ where: { id }, select: { branchId: true, createdBy: true } }),
      ),
  },
  customer: {
    view: 'customers.view',
    manage: 'customers.manage',
    load: async (tx, id) =>
      (await tx.customer.count({ where: { id } })) ? { branchId: null, ownerId: null } : null,
  },
  product: {
    view: 'catalog.view',
    manage: 'catalog.manage',
    load: async (tx, id) =>
      (await tx.product.count({ where: { id } })) ? { branchId: null, ownerId: null } : null,
  },
};

/**
 * Adjuntos (03 §11). El contenido va directo del navegador al almacenamiento con URL firmadas de
 * pocos minutos (nunca URL públicas permanentes); se analiza con antivirus y sólo un archivo
 * `clean` puede descargarse.
 */
@Injectable()
export class FilesService implements OnModuleInit {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FILE_SCANNER) private readonly scanner: FileScanner,
    private readonly tenantDb: TenantDb,
    private readonly systemDb: SystemDb,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
    private readonly queues: QueueService,
    private readonly jobs: JobRegistry,
    private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.jobs.register(QueueName.files, SCAN_JOB, (job: Job) => {
      const { organizationId, fileId } = job.data as { organizationId: string; fileId: string };
      return requestContext.run(
        { requestId: `job:${job.id}`, actorType: 'system', organizationId },
        () => this.scan(organizationId, fileId),
      );
    });
    this.scheduler.register({
      id: 'files-maintenance',
      queue: QueueName.maintenance,
      jobName: MAINTENANCE_JOB,
      everyMs: 15 * 60_000,
    });
    this.jobs.register(QueueName.maintenance, MAINTENANCE_JOB, () => this.maintenance());
  }

  private async owner(
    tx: Tx,
    ctx: AccessContext,
    type: FileOwnerType,
    id: string,
    action: 'view' | 'manage',
  ): Promise<RecordAccess> {
    const rule = OWNERS[type];
    const record = await rule.load(tx, id);
    if (!record) throw new AppError(ErrorCode.notFound);
    this.access.assert(ctx, rule.view, record);
    if (action === 'manage') this.access.assert(ctx, rule.manage, record);
    return record;
  }

  async list(ownerType: FileOwnerType, ownerId: string): Promise<{ items: FileDto[] }> {
    const ctx = this.access.current();
    return this.tenantDb.run(async (tx) => {
      const record = await this.owner(tx, ctx, ownerType, ownerId, 'view');
      const rows = await tx.fileObject.findMany({
        where: { ownerType, ownerId, deletedAt: null, status: { not: 'pending' } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const canManage = this.access.allows(ctx, OWNERS[ownerType].manage, record);
      return { items: await this.toDto(tx, rows, canManage) };
    });
  }

  async create(input: CreateFile): Promise<FileUpload> {
    const ctx = this.access.current();
    const file = await this.tenantDb.run(async (tx) => {
      const record = await this.owner(tx, ctx, input.ownerType, input.ownerId, 'manage');
      const count = await tx.fileObject.count({
        where: { ownerType: input.ownerType, ownerId: input.ownerId, deletedAt: null },
      });
      if (count >= MAX_PER_OWNER) {
        throw new AppError(ErrorCode.conflict, undefined, [
          { path: 'file', code: 'too_many_files' },
        ]);
      }
      const id = newId();
      const row = await tx.fileObject.create({
        data: {
          id,
          organizationId: currentOrganizationId(),
          ownerType: input.ownerType,
          ownerId: input.ownerId,
          filename: input.filename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          storageKey: `${currentOrganizationId()}/${input.ownerType}/${input.ownerId}/${id}`,
          uploadedBy: ctx.memberId,
          createdAt: this.clock.now(),
        },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'file.uploaded',
        entityType: input.ownerType,
        entityId: input.ownerId,
        branchId: record.branchId,
        context: {
          fileId: id,
          filename: input.filename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
        },
      });
      return { row, dto: (await this.toDto(tx, [row], true))[0]! };
    });
    const upload = await this.storage.presignUpload(file.row.storageKey, input);
    return { file: file.dto, upload };
  }

  /** El navegador terminó de subir: se verifica el tamaño y se encola el análisis. */
  async complete(id: string): Promise<FileDto> {
    const ctx = this.access.current();
    const pending = await this.tenantDb.run((tx) =>
      tx.fileObject.findFirst({
        where: { id, uploadedBy: ctx.memberId, status: 'pending', deletedAt: null },
      }),
    );
    if (!pending) throw new AppError(ErrorCode.notFound);
    const size = await this.storage.size(pending.storageKey);
    if (size === null || size !== pending.sizeBytes) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: 'file', code: 'upload_incomplete' },
      ]);
    }
    return this.tenantDb.run(async (tx) => {
      const res = await tx.fileObject.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'uploaded' },
      });
      const row = await tx.fileObject.findFirstOrThrow({ where: { id } });
      if (res.count > 0) {
        const organizationId = currentOrganizationId();
        onCommit(() => void this.enqueueScan(organizationId, id, '0'));
      }
      return (await this.toDto(tx, [row], true))[0]!;
    });
  }

  async download(id: string): Promise<{ url: string }> {
    const ctx = this.access.current();
    const file = await this.tenantDb.run(async (tx) => {
      const row = await tx.fileObject.findFirst({ where: { id, deletedAt: null } });
      if (!row) throw new AppError(ErrorCode.notFound);
      await this.owner(tx, ctx, row.ownerType as FileOwnerType, row.ownerId, 'view');
      if (row.status !== 'clean') {
        throw new AppError(ErrorCode.conflict, undefined, [{ path: 'file', code: 'not_scanned' }]);
      }
      return row;
    });
    return { url: await this.storage.presignDownload(file.storageKey, file) };
  }

  async remove(id: string): Promise<void> {
    const ctx = this.access.current();
    await this.tenantDb.run(async (tx) => {
      const row = await tx.fileObject.findFirst({ where: { id, deletedAt: null } });
      if (!row) throw new AppError(ErrorCode.notFound);
      const record = await this.owner(
        tx,
        ctx,
        row.ownerType as FileOwnerType,
        row.ownerId,
        'manage',
      );
      await tx.fileObject.update({
        where: { id },
        data: { deletedAt: this.clock.now(), deletedBy: ctx.memberId },
      });
      await this.audit.record(tx, {
        category: 'data',
        action: 'file.deleted',
        entityType: row.ownerType,
        entityId: row.ownerId,
        branchId: record.branchId,
        context: { fileId: id, filename: row.filename },
      });
      onCommit(() => void this.storage.delete(row.storageKey).catch(() => undefined));
    });
  }

  private async toDto(tx: Tx, rows: FileObject[], canManage: boolean): Promise<FileDto[]> {
    const members = await memberRefs(
      tx,
      rows.map((r) => r.uploadedBy),
    );
    return rows.map((r) => ({
      id: r.id,
      ownerType: r.ownerType as FileOwnerType,
      ownerId: r.ownerId,
      filename: r.filename,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      status: r.status,
      uploadedBy: memberOf(members, r.uploadedBy),
      createdAt: r.createdAt.toISOString(),
      can: { download: r.status === 'clean', delete: canManage },
    }));
  }

  private async enqueueScan(organizationId: string, fileId: string, round: string): Promise<void> {
    await this.queues
      .get(QueueName.files)
      .add(SCAN_JOB, { organizationId, fileId }, { jobId: jobId('file-scan', fileId, round) })
      .catch((err: unknown) => this.logger.warn({ err, fileId }, 'No se pudo encolar el análisis'));
  }

  /** Un error del antivirus relanza: BullMQ reintenta y, si se agota, el mantenimiento reencola. */
  private async scan(organizationId: string, fileId: string): Promise<{ status: string }> {
    const file = await this.tenantDb.run(
      (tx) =>
        tx.fileObject.findFirst({ where: { id: fileId, status: 'uploaded', deletedAt: null } }),
      { organizationId },
    );
    if (!file) return { status: 'skipped' };
    const result = await this.scanner.scan(await this.storage.read(file.storageKey));
    await this.tenantDb.run(
      async (tx) => {
        await tx.fileObject.update({
          where: { id: file.id },
          data: { status: result, scannedAt: this.clock.now() },
        });
        if (result === 'infected') {
          await this.audit.record(tx, {
            category: 'security',
            action: 'file.infected',
            entityType: file.ownerType,
            entityId: file.ownerId,
            context: { fileId: file.id, filename: file.filename },
          });
          if (file.uploadedBy) {
            await this.notifier.notify(tx, {
              type: 'file_infected',
              memberIds: [file.uploadedBy],
              params: { filename: file.filename },
              href: null,
              dedupeKey: `file_infected:${file.id}`,
            });
          }
        }
      },
      { organizationId },
    );
    if (result === 'infected') await this.storage.delete(file.storageKey).catch(() => undefined);
    return { status: result };
  }

  /** Borra subidas abandonadas (más de un día) y reencola análisis perdidos. */
  private async maintenance(): Promise<{ purged: number; resumed: number }> {
    let purged = 0;
    let resumed = 0;
    const now = this.clock.now();
    const abandoned = new Date(now.getTime() - 86_400_000);
    const stale = new Date(now.getTime() - 30 * 60_000);
    const orgs = (await this.systemDb.listOrganizations()).filter((o) => o.status === 'active');
    for (const o of orgs) {
      await requestContext.run(
        { requestId: `job:${MAINTENANCE_JOB}`, actorType: 'system', organizationId: o.id },
        async () => {
          const { old, waiting } = await this.tenantDb.run(
            async (tx) => {
              const old = await tx.fileObject.findMany({
                where: { status: 'pending', createdAt: { lt: abandoned } },
                select: { id: true, storageKey: true },
                take: 500,
              });
              if (old.length) {
                await tx.fileObject.deleteMany({ where: { id: { in: old.map((f) => f.id) } } });
              }
              const waiting = await tx.fileObject.findMany({
                where: { status: 'uploaded', deletedAt: null, createdAt: { lt: stale } },
                select: { id: true },
                take: 200,
              });
              return { old, waiting };
            },
            { organizationId: o.id },
          );
          for (const f of old) await this.storage.delete(f.storageKey).catch(() => undefined);
          for (const f of waiting) {
            await this.enqueueScan(o.id, f.id, `r${Math.floor(now.getTime() / 900_000)}`);
          }
          purged += old.length;
          resumed += waiting.length;
        },
      );
    }
    return { purged, resumed };
  }
}
