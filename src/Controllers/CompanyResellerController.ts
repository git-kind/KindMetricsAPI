import type { FastifyInstance } from 'fastify';
import { buildErrorResponse, buildSuccessResponse, createError } from '../Helpers/ResponseHelper.js';
import { authenticate } from '../Middleware/Security.js';
import { requireCompanyManagementProfile } from '../Middleware/CompanyManagementAccess.js';
import { companyResellerParamsSchema, createCompanyResellerSchema, updateCompanyResellerSchema } from '../Models/Companies/CompanyResellerDto.js';
import { CompanyResellerService } from '../Services/CompanyResellerService.js';

const service = new CompanyResellerService();
const adminHooks = [authenticate, requireCompanyManagementProfile(['Admin'])];

function validationErrors(error: { issues: { message: string; path: PropertyKey[] }[] }) {
  return error.issues.map((issue) => createError('VALIDATION_ERROR', issue.message, issue.path.map(String).join('.')));
}

export async function companyResellerRoutes(app: FastifyInstance) {
  app.get('/companies/management/:companyId/resellers', { preHandler: adminHooks, schema: { tags: ['Company resellers'] } }, async (request, reply) => {
    const params = companyResellerParamsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send(buildErrorResponse('Identificador inválido.', validationErrors(params.error), request.id));
    }
    const resellers = await service.list(params.data.companyId);
    return reply.code(200).send(buildSuccessResponse(resellers, request.id, 'Resellers obtenidos correctamente.'));
  });

  app.post('/companies/management/:companyId/resellers', { preHandler: adminHooks, schema: { tags: ['Company resellers'] } }, async (request, reply) => {
    const params = companyResellerParamsSchema.safeParse(request.params);
    const body = createCompanyResellerSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return reply
        .code(400)
        .send(
          buildErrorResponse(
            'Existen errores de validación.',
            [...(!params.success ? validationErrors(params.error) : []), ...(!body.success ? validationErrors(body.error) : [])],
            request.id,
          ),
        );
    }
    const reseller = await service.create(params.data.companyId, body.data);
    return reply.code(201).send(buildSuccessResponse(reseller, request.id, 'Reseller creado correctamente.'));
  });

  app.put(
    '/companies/management/:companyId/resellers/:resellerGuid',
    { preHandler: adminHooks, schema: { tags: ['Company resellers'] } },
    async (request, reply) => {
      const params = companyResellerParamsSchema.safeParse(request.params);
      const body = updateCompanyResellerSchema.safeParse(request.body);
      if (!params.success || !params.data.resellerGuid || !body.success) {
        return reply
          .code(400)
          .send(
            buildErrorResponse(
              'Existen errores de validación.',
              [
                ...(!params.success ? validationErrors(params.error) : []),
                ...(params.success && !params.data.resellerGuid
                  ? [createError('VALIDATION_ERROR', 'El identificador del reseller es obligatorio.', 'resellerGuid')]
                  : []),
                ...(!body.success ? validationErrors(body.error) : []),
              ],
              request.id,
            ),
          );
      }
      const reseller = await service.update(params.data.companyId, params.data.resellerGuid, body.data);
      return reply.code(200).send(buildSuccessResponse(reseller, request.id, 'Reseller actualizado correctamente.'));
    },
  );

  app.delete(
    '/companies/management/:companyId/resellers/:resellerGuid',
    { preHandler: adminHooks, schema: { tags: ['Company resellers'] } },
    async (request, reply) => {
      const params = companyResellerParamsSchema.safeParse(request.params);
      if (!params.success || !params.data.resellerGuid) {
        return reply
          .code(400)
          .send(
            buildErrorResponse(
              'Identificador inválido.',
              params.success
                ? [createError('VALIDATION_ERROR', 'El identificador del reseller es obligatorio.', 'resellerGuid')]
                : validationErrors(params.error),
              request.id,
            ),
          );
      }
      await service.delete(params.data.companyId, params.data.resellerGuid);
      return reply.code(204).send();
    },
  );
}
