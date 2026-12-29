import { Logger, Module } from '@nestjs/common';
import { ENV } from '../../core/config/config.module';
import type { Env } from '../../core/config/env';
import { AccessModule } from '../access/access.module';
import { AuditModule } from '../audit/audit.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { ClamAvScanner, FILE_SCANNER, NoopScanner, OBJECT_STORAGE, S3Storage } from './storage';

/** Adjuntos (03 §11): almacenamiento compatible con S3 y antivirus detrás de puertos propios. */
@Module({
  imports: [AccessModule, AuditModule],
  controllers: [FilesController],
  providers: [
    {
      provide: OBJECT_STORAGE,
      inject: [ENV],
      useFactory: (env: Env) => {
        const storage = new S3Storage(env);
        if (env.NODE_ENV !== 'production') {
          void storage
            .ensureBucket()
            .catch((err: unknown) =>
              new Logger('FilesModule').warn({ err }, 'No se pudo preparar el bucket'),
            );
        }
        return storage;
      },
    },
    {
      provide: FILE_SCANNER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.FILE_SCANNER === 'clamav'
          ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT)
          : new NoopScanner(),
    },
    FilesService,
  ],
  exports: [FilesService],
})
export class FilesModule {}
