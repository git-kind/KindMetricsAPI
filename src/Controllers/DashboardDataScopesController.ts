import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildSuccessResponse } from '../Helpers/ResponseHelper.js';
import { DashboardDataScopesService } from '../Services/DashboardDataScopesService.js';

const service = new DashboardDataScopesService();

export class DashboardDataScopesController {
  async listResellers(request: FastifyRequest, reply: FastifyReply) {
    const userGuid = request.principal!.platformAdmin === true ? undefined : request.principal!.sub;
    const data = await service.listResellers(request.company!, userGuid);
    return reply.code(200).send(buildSuccessResponse(data, request.id, 'Resellers obtenidos correctamente.'));
  }
}

export const dashboardDataScopesController = new DashboardDataScopesController();
