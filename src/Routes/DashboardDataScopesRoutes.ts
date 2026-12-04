import type { FastifyInstance } from 'fastify';
import { dashboardDataScopesController } from '../Controllers/DashboardDataScopesController.js';
import { authenticate, resolveCompany, resolveDashboardReadAccess } from '../Middleware/Security.js';
import { dashboardDataScopeListApiResponseSchema } from '../Models/Dashboards/DashboardDataScopeDto.js';

const read = [authenticate, resolveCompany, resolveDashboardReadAccess] as const;

export async function dashboardDataScopesRoutes(app: FastifyInstance) {
  app.get(
    '/dashboard-data-scopes',
    {
      preHandler: [...read],
      schema: {
        tags: ['Dashboard Data Scopes'],
        security: [{ bearerAuth: [], companyCode: [] }],
        response: { 200: dashboardDataScopeListApiResponseSchema },
      },
    },
    (request, reply) => dashboardDataScopesController.listResellers(request, reply),
  );
}
