import type { FastifyInstance } from 'fastify';
import { dashboardResourcesController } from '../Controllers/DashboardResourcesController.js';
import { authenticate, requireKindTechDashboardAdmin, resolveKindTechContext, resolveKindTechDashboardReadAccess } from '../Middleware/Security.js';
import { requireCompanyDashboardAccess } from '../Middleware/CompanyDashboardAccess.js';
import {
  createDashboardResourceSchema,
  dashboardResourceApiResponseSchema,
  dashboardResourceGuidParamsSchema,
  dashboardResourceListApiResponseSchema,
  dashboardResourceListQuerySchema,
  dashboardResourceParamsSchema,
  dashboardTabResourcesParamsSchema,
  dashboardTabPanelProcedureListApiResponseSchema,
  deleteDashboardResourceQuerySchema,
  replaceDashboardTabResourcesSchema,
  updateDashboardResourceSchema,
} from '../Models/Dashboards/DashboardResourceDto.js';

const read = [authenticate, resolveKindTechContext, resolveKindTechDashboardReadAccess, requireCompanyDashboardAccess] as const;
const write = [authenticate, resolveKindTechContext, requireKindTechDashboardAdmin] as const;
const security = [{ bearerAuth: [] }];
const tags = ['Dashboard Resources'];

export async function dashboardResourcesRoutes(app: FastifyInstance) {
  app.get(
    '/dashboards/:dashboardGuid/resources',
    {
      preHandler: [...read],
      schema: {
        tags,
        security,
        params: dashboardResourceParamsSchema,
        querystring: dashboardResourceListQuerySchema,
        response: { 200: dashboardResourceListApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.list(request, reply),
  );
  app.get(
    '/dashboards/:dashboardGuid/resources/:resourceGuid',
    {
      preHandler: [...read],
      schema: {
        tags,
        security,
        params: dashboardResourceGuidParamsSchema,
        response: { 200: dashboardResourceApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.get(request, reply),
  );
  app.post(
    '/dashboards/:dashboardGuid/resources',
    {
      preHandler: [...write],
      schema: {
        tags,
        security,
        params: dashboardResourceParamsSchema,
        body: createDashboardResourceSchema,
        response: { 201: dashboardResourceApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.create(request, reply),
  );
  app.patch(
    '/dashboards/:dashboardGuid/resources/:resourceGuid',
    {
      preHandler: [...write],
      schema: {
        tags,
        security,
        params: dashboardResourceGuidParamsSchema,
        body: updateDashboardResourceSchema,
        response: { 200: dashboardResourceApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.update(request, reply),
  );
  app.delete(
    '/dashboards/:dashboardGuid/resources/:resourceGuid',
    {
      preHandler: [...write],
      schema: {
        tags,
        security,
        params: dashboardResourceGuidParamsSchema,
        querystring: deleteDashboardResourceQuerySchema,
      },
    },
    (request, reply) => dashboardResourcesController.delete(request, reply),
  );
  app.get(
    '/dashboards/:dashboardGuid/tabs/:tabGuid/procedures',
    {
      preHandler: [...read],
      schema: {
        tags,
        security,
        params: dashboardTabResourcesParamsSchema,
        response: { 200: dashboardResourceListApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.listTabProcedures(request, reply),
  );
  app.get(
    '/dashboards/:dashboardGuid/tabs/:tabGuid/panel-procedures',
    {
      preHandler: [...read],
      schema: {
        tags,
        security,
        params: dashboardTabResourcesParamsSchema,
        response: { 200: dashboardTabPanelProcedureListApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.listTabPanelProcedures(request, reply),
  );
  app.put(
    '/dashboards/:dashboardGuid/tabs/:tabGuid/procedures',
    {
      preHandler: [...write],
      schema: {
        tags,
        security,
        params: dashboardTabResourcesParamsSchema,
        body: replaceDashboardTabResourcesSchema,
        response: { 200: dashboardResourceListApiResponseSchema },
      },
    },
    (request, reply) => dashboardResourcesController.replaceTabProcedures(request, reply),
  );
}
