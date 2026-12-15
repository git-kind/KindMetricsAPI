import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { companyDashboardAccessController } from '../Controllers/CompanyDashboardAccessController.js';
import { authenticate } from '../Middleware/Security.js';
import { requireCompanyManagementProfile } from '../Middleware/CompanyManagementAccess.js';
import { companyDashboardSummarySchema } from '../Models/CompanyDashboards/CompanyDashboardDto.js';

const apiResponseSchema = <T extends z.ZodType>(dataSchema: T) =>
  z.object({
    success: z.boolean(),
    message: z.string(),
    data: dataSchema.nullable(),
    errors: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })),
    meta: z.object({ requestId: z.string() }),
  });
const listResponseSchema = apiResponseSchema(z.array(companyDashboardSummarySchema));
const itemResponseSchema = apiResponseSchema(companyDashboardSummarySchema);

export async function companyDashboardAccessRoutes(app: FastifyInstance) {
  const adminHooks = [authenticate, requireCompanyManagementProfile(['Admin'])];

  app.get(
    '/companies/management/:companyId/dashboards',
    {
      preHandler: adminHooks,
      schema: {
        tags: ['Company Dashboards'],
        security: [{ bearerAuth: [] }],
        response: { 200: listResponseSchema },
      },
    },
    (request, reply) => companyDashboardAccessController.list(request, reply),
  );

  app.put(
    '/companies/management/:companyId/dashboards/:dashboardId',
    {
      preHandler: adminHooks,
      schema: {
        tags: ['Company Dashboards'],
        security: [{ bearerAuth: [] }],
        response: { 200: itemResponseSchema },
      },
    },
    (request, reply) => companyDashboardAccessController.assign(request, reply),
  );

  app.delete(
    '/companies/management/:companyId/dashboards/:dashboardId',
    {
      preHandler: adminHooks,
      schema: {
        tags: ['Company Dashboards'],
        security: [{ bearerAuth: [] }],
        response: { 200: itemResponseSchema },
      },
    },
    (request, reply) => companyDashboardAccessController.revoke(request, reply),
  );
}
