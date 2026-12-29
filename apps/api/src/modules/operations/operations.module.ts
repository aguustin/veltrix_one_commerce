import { Module } from '@nestjs/common';
import { FiscalModule } from '../fiscal/fiscal.module';
import { IntegrityModule } from './integrity.module';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';

/**
 * Operación y puesta en marcha: verificación de integridad (diaria en el worker y por CLI) y
 * primeros pasos de una organización nueva.
 */
@Module({
  imports: [FiscalModule, IntegrityModule],
  controllers: [SetupController],
  providers: [SetupService],
})
export class OperationsModule {}
