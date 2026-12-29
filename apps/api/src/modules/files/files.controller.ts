import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CreateFileSchema, FileListQuerySchema, type CreateFile } from '@commerce/contracts';
import { z } from 'zod';
import { AnyMember } from '../../core/auth/access.decorators';
import { ZodPipe } from '../../core/validation/zod.pipe';

import { FilesService } from './files.service';

/** Los ids son UUID v7: ParseUUIDPipe sólo acepta v1–v5. */
const Id = new ZodPipe(z.string().uuid());

/** El permiso depende del registro dueño del adjunto: lo evalúa el servicio. */
@Controller('files')
@AnyMember()
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Get()
  list(@Query(new ZodPipe(FileListQuerySchema)) query: z.infer<typeof FileListQuerySchema>) {
    return this.files.list(query.ownerType, query.ownerId);
  }

  @Post()
  create(@Body(new ZodPipe(CreateFileSchema)) body: CreateFile) {
    return this.files.create(body);
  }

  @Post(':id/complete')
  complete(@Param('id', Id) id: string) {
    return this.files.complete(id);
  }

  @Get(':id/download')
  download(@Param('id', Id) id: string) {
    return this.files.download(id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', Id) id: string) {
    return this.files.remove(id);
  }
}
