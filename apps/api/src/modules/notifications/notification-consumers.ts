import { Injectable, type OnModuleInit } from '@nestjs/common';
import { DomainEventType } from '@commerce/contracts';
import type { DomainEvent } from '@commerce/db';
import type { Tx } from '../../core/db/prisma.service';
import { ConsumerRegistry } from '../../core/outbox/consumer-registry';
import { Notifier } from './notifier';

type Payload = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * Avisos que nacen de eventos de dominio (03 §12). Corren con el recibo del consumidor: un aviso
 * por evento y destinatario, aunque el evento se reprocese.
 */
@Injectable()
export class NotificationConsumers implements OnModuleInit {
  constructor(
    private readonly consumers: ConsumerRegistry,
    private readonly notifier: Notifier,
  ) {}

  onModuleInit(): void {
    this.consumers.register({
      name: 'notifications.alerts',
      eventTypes: [
        DomainEventType.obligationDueSoon,
        DomainEventType.obligationOverdue,
        DomainEventType.inventoryLowStock,
        DomainEventType.stockOperationPendingApproval,
        DomainEventType.cashShiftClosed,
      ],
      handle: (event, tx) => this.handle(event, tx),
    });
  }

  private async handle(event: DomainEvent, tx: Tx): Promise<void> {
    const p = (event.payload ?? {}) as Payload;
    switch (event.eventType) {
      case DomainEventType.obligationDueSoon:
      case DomainEventType.obligationOverdue: {
        const type =
          event.eventType === DomainEventType.obligationDueSoon
            ? 'obligation_due_soon'
            : 'obligation_overdue';
        await this.notifier.notifyPermission(tx, 'finance.view', null, {
          type,
          params: {
            number: str(p.number),
            direction: str(p.direction),
            amount: str(p.outstanding),
            currency: str(p.currency),
            dueOn: str(p.dueOn),
          },
          href: '/finance/obligations',
          dedupeKey: `${type}:${event.entityId}`,
        });
        return;
      }
      case DomainEventType.inventoryLowStock: {
        const warehouseId = str(p.warehouseId);
        const variantId = str(p.variantId);
        if (!warehouseId || !variantId) return;
        const [warehouse, variant] = await Promise.all([
          tx.warehouse.findFirst({
            where: { id: warehouseId },
            select: { name: true, branchId: true },
          }),
          tx.variant.findFirst({
            where: { id: variantId },
            select: { sku: true, product: { select: { name: true } } },
          }),
        ]);
        if (!warehouse || !variant) return;
        await this.notifier.notifyPermission(
          tx,
          'inventory.view',
          { ownerId: null, branchId: warehouse.branchId },
          {
            type: 'low_stock',
            params: {
              product: variant.product.name,
              sku: variant.sku,
              warehouse: warehouse.name,
              available: str(p.available),
              minimum: str(p.minQuantity),
            },
            href: '/inventory/replenishment',
            // Un aviso por vez que la regla queda por debajo del mínimo.
            dedupeKey: `low_stock:${event.id}`,
          },
        );
        return;
      }
      case DomainEventType.stockOperationPendingApproval: {
        const branchId = str(p.branchId);
        await this.notifier.notifyPermission(
          tx,
          'inventory.adjust.approve',
          { ownerId: null, branchId },
          {
            type: 'stock_approval_pending',
            params: { kind: str(p.kind) },
            href: '/inventory/operations',
            dedupeKey: `stock_approval_pending:${event.entityId}`,
          },
        );
        return;
      }
      case DomainEventType.cashShiftClosed: {
        if (p.differenceStatus !== 'pending') return;
        const shift = await tx.cashShift.findFirst({
          where: { id: event.entityId },
          select: { branchId: true },
        });
        if (!shift) return;
        await this.notifier.notifyPermission(
          tx,
          'cash.difference.approve',
          { ownerId: null, branchId: shift.branchId },
          {
            type: 'cash_difference_pending',
            params: { number: typeof p.number === 'number' ? p.number : str(p.number) },
            href: '/cash/treasury',
            dedupeKey: `cash_difference_pending:${event.entityId}`,
          },
        );
        return;
      }
    }
  }
}
