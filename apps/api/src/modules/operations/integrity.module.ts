import { Module } from '@nestjs/common';
import { IntegrityService } from './integrity.service';

/** Verificación de integridad. Sin dependencias de dominio: la usa también el CLI (ops/integrity). */
@Module({ providers: [IntegrityService], exports: [IntegrityService] })
export class IntegrityModule {}
