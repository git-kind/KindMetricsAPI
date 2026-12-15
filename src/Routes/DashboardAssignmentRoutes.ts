import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dashboardAssignmentController } from '../Controllers/DashboardAssignmentController.js';
import { authenticate, requireDashboardAdmin, resolveCompany } from '../Middleware/Security.js';
import { dashboardGuidParamsSchema } from '../Models/Dashboards/DashboardDto.js';

const assignmentCountsSchema = z
  .object({
    table: z.number().int().nonnegative(),
    view: z.number().int().nonnegative(),
    procedure: z.number().int().nonnegative(),
  })
  .strict();
const assignmentResultSchema = z.object({
  created: assignmentCountsSchema,
  updated: assignmentCountsSchema,
  skipped: assignmentCountsSchema,
});
const responseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z
    .nullable(assignmentResultSchema),
  errors: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })),
  meta: z.object({ requestId: z.string() }),
});

export async function dashboardAssignmentRoutes(app: FastifyInstance) {
  app.post(
    '/dashboards/assign-all',
    {
      preHandler: [authenticate, resolveCompany, requireDashboardAdmin],
      schema: {
        tags: ['Dashboards'],
        security: [{ bearerAuth: [], companyCode: [] }],
        response: { 200: responseSchema },
      },
    },
    (request, reply) => dashboardAssignmentController.assignAll(request, reply),
  );

  app.post(
    '/dashboards/:guid/assign',
    {
      preHandler: [authenticate, resolveCompany, requireDashboardAdmin],
      schema: {
        tags: ['Dashboards'],
        security: [{ bearerAuth: [], companyCode: [] }],
        params: dashboardGuidParamsSchema,
        response: { 200: responseSchema },
      },
    },
    (request, reply) => dashboardAssignmentController.assign(request, reply),
  );
}
