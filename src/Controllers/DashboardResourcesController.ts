import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildErrorResponse, buildSuccessResponse, createError } from '../Helpers/ResponseHelper.js';
import {
  createDashboardResourceSchema,
  dashboardResourceGuidParamsSchema,
  dashboardResourceListQuerySchema,
  dashboardResourceParamsSchema,
  dashboardTabResourcesParamsSchema,
  deleteDashboardResourceQuerySchema,
  replaceDashboardTabResourcesSchema,
  updateDashboardResourceSchema,
} from '../Models/Dashboards/DashboardResourceDto.js';
import { DashboardResourcesService } from '../Services/DashboardResourcesService.js';

const service = new DashboardResourcesService();

function validationErrors(error: { issues: { message: string; path: PropertyKey[] }[] }) {
  return error.issues.map((issue) => createError('VALIDATION_ERROR', issue.message, issue.path.map(String).join('.')));
}

export class DashboardResourcesController {
  async list(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardResourceParamsSchema.safeParse(request.params);
    const query = dashboardResourceListQuerySchema.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply
        .code(400)
        .send(
          buildErrorResponse(
            'Existen errores de validación.',
            [...(params.success ? [] : validationErrors(params.error)), ...(query.success ? [] : validationErrors(query.error))],
            request.id,
          ),
        );
    }
    const status = query.data.status ?? (request.dashboardCanManage ? undefined : 'ACTIVE');
    const data = await service.list(request.company!, params.data.dashboardGuid, query.data.type, status);
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Recursos del Dashboard obtenidos correctamente.'));
  }

  async get(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardResourceGuidParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(params.error), request.id));
    }
    const data = await service.get(request.company!, params.data.dashboardGuid, params.data.resourceGuid);
    if (data.status !== 'ACTIVE' && !request.dashboardCanManage) {
      return reply
        .code(404)
        .send(buildErrorResponse('Recurso no encontrado.', [createError('DASHBOARD_RESOURCE_NOT_FOUND', 'El recurso del Dashboard no existe.')], request.id));
    }
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Recurso del Dashboard obtenido correctamente.'));
  }

  async create(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardResourceParamsSchema.safeParse(request.params);
    const input = createDashboardResourceSchema.safeParse(request.body);
    if (!params.success || !input.success) {
      return reply
        .code(400)
        .send(
          buildErrorResponse(
            'Existen errores de validación.',
            [...(params.success ? [] : validationErrors(params.error)), ...(input.success ? [] : validationErrors(input.error))],
            request.id,
          ),
        );
    }
    const data = await service.create(request.company!, params.data.dashboardGuid, input.data, request.principal!.sub);
    return reply.code(201).send(buildSuccessResponse(data, request.id, 'Recurso del Dashboard creado correctamente.'));
  }

  async update(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardResourceGuidParamsSchema.safeParse(request.params);
    const input = updateDashboardResourceSchema.safeParse(request.body);
    if (!params.success || !input.success) {
      return reply
        .code(400)
        .send(
          buildErrorResponse(
            'Existen errores de validación.',
            [...(params.success ? [] : validationErrors(params.error)), ...(input.success ? [] : validationErrors(input.error))],
            request.id,
          ),
        );
    }
    const data = await service.update(request.company!, params.data.dashboardGuid, params.data.resourceGuid, input.data, request.principal!.sub);
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Recurso del Dashboard actualizado correctamente.'));
  }

  async delete(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardResourceGuidParamsSchema.safeParse(request.params);
    const query = deleteDashboardResourceQuerySchema.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply
        .code(400)
        .send(
          buildErrorResponse(
            'Existen errores de validación.',
            [...(params.success ? [] : validationErrors(params.error)), ...(query.success ? [] : validationErrors(query.error))],
            request.id,
          ),
        );
    }
    await service.delete(request.company!, params.data.dashboardGuid, params.data.resourceGuid, query.data.expectedVersion);
    return reply.code(204).send();
  }

  async listTabProcedures(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardTabResourcesParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(params.error), request.id));
    }
    const data = await service.listTabProcedures(request.company!, params.data.dashboardGuid, params.data.tabGuid);
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Procedimientos de la pestaña obtenidos correctamente.'));
  }

  async listTabPanelProcedures(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardTabResourcesParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(params.error), request.id));
    }
    const data = await service.listTabPanelProcedures(
      request.company!,
      params.data.dashboardGuid,
      params.data.tabGuid,
      request.principal!.sub,
    );
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Procedimientos de Panel de la pestaña obtenidos correctamente.'));
  }

  async replaceTabProcedures(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardTabResourcesParamsSchema.safeParse(request.params);
    const input = replaceDashboardTabResourcesSchema.safeParse(request.body);
    if (!params.success || !input.success) {
      return reply
        .code(400)
        .send(
          buildErrorResponse(
            'Existen errores de validación.',
            [...(params.success ? [] : validationErrors(params.error)), ...(input.success ? [] : validationErrors(input.error))],
            request.id,
          ),
        );
    }
    const data = await service.replaceTabProcedures(request.company!, params.data.dashboardGuid, params.data.tabGuid, input.data, request.principal!.sub);
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Procedimientos asignados a la pestaña correctamente.'));
  }
}

export const dashboardResourcesController = new DashboardResourcesController();
