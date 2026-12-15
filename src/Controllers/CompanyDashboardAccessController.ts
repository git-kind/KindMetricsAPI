import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildErrorResponse, buildSuccessResponse, createError } from '../Helpers/ResponseHelper.js';
import {
  companyDashboardItemParamsSchema,
  companyDashboardListQuerySchema,
  companyDashboardParamsSchema,
} from '../Models/CompanyDashboards/CompanyDashboardDto.js';
import { CompanyDashboardAccessService } from '../Services/CompanyDashboardAccessService.js';

const service = new CompanyDashboardAccessService();

function validationErrors(error: { issues: { message: string; path: PropertyKey[] }[] }) {
  return error.issues.map((issue) => createError('VALIDATION_ERROR', issue.message, issue.path.map(String).join('.')));
}

export class CompanyDashboardAccessController {
  async list(request: FastifyRequest, reply: FastifyReply) {
    const params = companyDashboardParamsSchema.safeParse(request.params);
    const query = companyDashboardListQuerySchema.safeParse(request.query);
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
    const dashboards = await service.list(params.data.companyId, query.data.search);
    return reply.code(200).send(buildSuccessResponse(dashboards, request.id, 'Dashboards de la empresa obtenidos correctamente.'));
  }

  async assign(request: FastifyRequest, reply: FastifyReply) {
    const params = companyDashboardItemParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(params.error), request.id));
    }
    const dashboard = await service.assign(params.data.companyId, params.data.dashboardId, request.principal!.sub);
    if (dashboard.resourceWarnings?.length) {
      request.log.warn(
        { dashboardId: dashboard.id, companyId: params.data.companyId, resourceWarnings: dashboard.resourceWarnings },
        'Dashboard granted with resource creation failures',
      );
      return reply
        .code(200)
        .send(
          buildSuccessResponse(
            dashboard,
            request.id,
            `Acceso concedido. No se pudieron crear ${dashboard.resourceWarnings.length} recurso(s); consulta la lista de advertencias devuelta por la API.`,
          ),
        );
    }
    return reply.code(200).send(buildSuccessResponse(dashboard, request.id, 'Dashboard asignado a la empresa.'));
  }

  async revoke(request: FastifyRequest, reply: FastifyReply) {
    const params = companyDashboardItemParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', validationErrors(params.error), request.id));
    }
    const dashboard = await service.revoke(params.data.companyId, params.data.dashboardId, request.principal!.sub);
    return reply.code(200).send(buildSuccessResponse(dashboard, request.id, 'Acceso al Dashboard revocado para la empresa.'));
  }
}

export const companyDashboardAccessController = new CompanyDashboardAccessController();
