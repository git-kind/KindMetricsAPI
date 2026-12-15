import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  createDashboardSchema,
  dashboardFiltersSchema,
  dashboardGuidParamsSchema,
  dashboardStatusRequestSchema,
  duplicateDashboardSchema,
  updateDashboardSchema,
} from '../Models/Dashboards/DashboardDto.js';
import { buildErrorResponse, buildPagination, buildSuccessResponse, createError } from '../Helpers/ResponseHelper.js';
import { DashboardsService } from '../Services/DashboardsService.js';

const service = new DashboardsService();

function validationErrors(error: { issues: { message: string; path: PropertyKey[] }[] }) {
  return error.issues.map((issue) => createError('VALIDATION_ERROR', issue.message, issue.path.map(String).join('.')));
}

function parseGuid(request: FastifyRequest, reply: FastifyReply): string | undefined {
  const parsed = dashboardGuidParamsSchema.safeParse(request.params);
  if (parsed.success) return parsed.data.guid;
  void reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(parsed.error), request.id));
  return undefined;
}

export class DashboardsController {
  async list(request: FastifyRequest, reply: FastifyReply) {
    const filters = dashboardFiltersSchema.safeParse(request.query);
    if (!filters.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(filters.error), request.id));
    }
    const canManage = request.dashboardCanManage ?? false;
    const result =
      request.company && request.company.id > 0
        ? await service.listForCompany(filters.data, canManage, request.company.id)
        : request.principal?.platformAdmin
          ? await service.list(filters.data, canManage)
          : await service.listForUser(filters.data, canManage, request.principal!.sub);
    return reply
      .code(200)
      .send(
        buildSuccessResponse(
          result.dashboards,
          request.id,
          'Dashboards obtenidos correctamente.',
          buildPagination(filters.data.page, filters.data.pageSize, result.total),
        ),
      );
  }

  async get(request: FastifyRequest, reply: FastifyReply) {
    const guid = parseGuid(request, reply);
    if (!guid) return reply;
    const dashboard = await service.get(guid, request.dashboardCanManage ?? false);
    return reply.code(200).send(buildSuccessResponse(dashboard, request.id, 'Dashboard obtenido correctamente.'));
  }

  async create(request: FastifyRequest, reply: FastifyReply) {
    const input = createDashboardSchema.safeParse(request.body);
    if (!input.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(input.error), request.id));
    }
    const created = await service.create(input.data, request.principal!.sub);
    return reply.code(201).send(buildSuccessResponse(created, request.id, 'Dashboard creado correctamente.'));
  }

  async update(request: FastifyRequest, reply: FastifyReply) {
    const guid = parseGuid(request, reply);
    if (!guid) return reply;
    const input = updateDashboardSchema.safeParse(request.body);
    if (!input.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(input.error), request.id));
    }
    const updated = await service.update(guid, input.data, request.principal!.sub);
    return reply.code(200).send(buildSuccessResponse(updated, request.id, 'Dashboard actualizado correctamente.'));
  }

  async duplicate(request: FastifyRequest, reply: FastifyReply) {
    const guid = parseGuid(request, reply);
    if (!guid) return reply;
    const input = duplicateDashboardSchema.safeParse(request.body ?? {});
    if (!input.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(input.error), request.id));
    }
    const duplicate = await service.duplicate(guid, input.data.name, input.data.includePanels, request.principal!.sub);
    return reply.code(201).send(buildSuccessResponse(duplicate, request.id, 'Dashboard duplicado correctamente.'));
  }

  async setStatus(request: FastifyRequest, reply: FastifyReply) {
    const guid = parseGuid(request, reply);
    if (!guid) return reply;
    const input = dashboardStatusRequestSchema.safeParse(request.body);
    if (!input.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(input.error), request.id));
    }
    const updated = await service.setStatus(guid, input.data.status, input.data.expectedVersion, request.principal!.sub);
    return reply.code(200).send(buildSuccessResponse(updated, request.id, 'Estado del Dashboard actualizado.'));
  }

  async delete(request: FastifyRequest, reply: FastifyReply) {
    const guid = parseGuid(request, reply);
    if (!guid) return reply;
    await service.delete(guid);
    return reply.code(204).send();
  }
}

export const dashboardsController = new DashboardsController();
