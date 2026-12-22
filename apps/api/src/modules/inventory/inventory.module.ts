import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { CountsService } from './counts.service';
import { InventoryController } from './inventory.controller';
import { OperationsService } from './operations.service';
import { ReplenishmentService } from './replenishment.service';
import { ReservationsService } from './reservations.service';
import { StockEngine } from './stock-engine';
import { StockService } from './stock.service';
import { TransfersService } from './transfers.service';

/** Inventario (02 §3, Etapa 3). StockEngine es la única puerta de escritura de existencias. */
@Module({
  imports: [AuditModule, AccessModule],
  controllers: [InventoryController],
  providers: [
    StockEngine,
    StockService,
    OperationsService,
    ReservationsService,
    TransfersService,
    CountsService,
    ReplenishmentService,
  ],
  exports: [StockEngine, StockService, OperationsService, ReservationsService],
})
export class InventoryModule {}
