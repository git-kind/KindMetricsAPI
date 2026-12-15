import type { FastifyReply, FastifyRequest } from 'fastify';
import { buildErrorResponse, createError } from '../Helpers/ResponseHelper.js';
import { companyDashboardAccessService } from '../Services/CompanyDashboardAccessService.js';
import { resolveCompany } from './Security.js';

function dashboardGuidFromParams(params: unknown): string | undefined {
  if (typeof params !== 'object' || params === null) return undefined;
  const record = params as Record<string, unknown>;
  if (typeof record.dashboardGuid === 'string') return record.dashboardGuid;
  if (typeof record.guid === 'string') return record.guid;
  return undefined;
}

export async function requireCompanyDashboardAccess(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const dashboardGuid = dashboardGuidFromParams(request.params);
  const companyHeader = request.headers['x-code-company'] ?? request.headers['x-company-code'];
  if (
    (request.principal?.platformAdmin || dashboardGuid !== undefined) &&
    (!request.company || request.company.id === 0) &&
    typeof companyHeader === 'string'
  ) {
    await resolveCompany(request, reply);
    if (reply.sent) return;
  }

  if (request.principal?.platformAdmin && request.company?.id === 0) return;
  if (request.principal?.platformAdmin && !request.company) return;
  if (!dashboardGuid) return;

  const companyIds =
    request.company && request.company.id > 0 ? [request.company.id] : await companyDashboardAccessService.listCompanyIdsForUser(request.principal!.sub);

  if (!(await companyDashboardAccessService.hasDashboardAccessForCompanies(companyIds, dashboardGuid))) {
    reply
      .code(404)
      .send(
        buildErrorResponse(
          'Dashboard no encontrado.',
          [createError('DASHBOARD_ACCESS_DENIED', 'El Dashboard no está habilitado para una empresa a la que tengas acceso.')],
          request.id,
        ),
      );
  }
}
