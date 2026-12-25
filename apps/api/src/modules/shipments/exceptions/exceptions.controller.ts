import {
  assignExceptionSchema,
  exceptionNoteSchema,
  listExceptionsQuerySchema,
  type AssignExceptionInput,
  type ExceptionDetail,
  type ExceptionNoteInput,
  type ExceptionSummary,
  type ListExceptionsQuery,
  type Page,
  type PersonRef,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { Auth, Roles } from '../../../platform/auth/decorators';
import { IdPipe } from '../../../platform/http/id.pipe';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { ExceptionsService } from './exceptions.service';

/** To open one, see `POST /api/shipments/:id/exceptions`. */
@Roles('dispatcher')
@Controller('api/exceptions')
export class ExceptionsController {
  constructor(private readonly exceptions: ExceptionsService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listExceptionsQuerySchema)) query: ListExceptionsQuery,
  ): Promise<Page<ExceptionSummary>> {
    return this.exceptions.list(auth, query);
  }

  /** Has to stay above `:id`. */
  @Get('assignees')
  assignees(): Promise<PersonRef[]> {
    return this.exceptions.assignees();
  }

  @Get(':id')
  get(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Exception')) id: string,
  ): Promise<ExceptionDetail> {
    return this.exceptions.get(auth, id);
  }

  @Put(':id/assignee')
  assign(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Exception')) id: string,
    @Body(new ZodPipe(assignExceptionSchema)) input: AssignExceptionInput,
  ): Promise<ExceptionDetail> {
    return this.exceptions.assign(auth, id, input);
  }

  @Post(':id/notes')
  addNote(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Exception')) id: string,
    @Body(new ZodPipe(exceptionNoteSchema)) { text }: ExceptionNoteInput,
  ): Promise<ExceptionDetail> {
    return this.exceptions.addNote(auth, id, text);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Exception')) id: string,
  ): Promise<ExceptionDetail> {
    return this.exceptions.resume(auth, id);
  }
}
