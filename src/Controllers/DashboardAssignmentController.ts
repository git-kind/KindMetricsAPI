import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildErrorResponse, buildSuccessResponse, createError } from '../Helpers/ResponseHelper.js';
import { dashboardGuidParamsSchema } from '../Models/Dashboards/DashboardDto.js';
import { DashboardAssignmentService } from '../Services/DashboardAssignmentService.js';

const service = new DashboardAssignmentService();

export class DashboardAssignmentController {
  async assignAll(request: FastifyRequest, reply: FastifyReply) {
    const result = await service.assignAll(request.company!);
    return reply.code(200).send(buildSuccessResponse(result, request.id, 'Elementos de los Dashboards asignados correctamente.'));
  }

  async assign(request: FastifyRequest, reply: FastifyReply) {
    const params = dashboardGuidParamsSchema.safeParse(request.params);
    if (!params.success) {
      const errors = params.error.issues.map((issue) => createError('VALIDATION_ERROR', issue.message, issue.path.map(String).join('.')));
      return reply.code(400).send(buildErrorResponse('Existen errores de validación.', errors, request.id));
    }
    const result = await service.assign(request.company!, params.data.guid);
    return reply.code(200).send(buildSuccessResponse(result, request.id, 'Elementos del Dashboard asignados correctamente.'));
  }
}

export const dashboardAssignmentController = new DashboardAssignmentController();
