import { z } from 'zod';

export const dashboardDataScopeSchema = z.object({
  id: z.string().regex(/^[1-9]\d{0,19}$/),
  guid: z.string().uuid(),
  companyId: z.number().int().positive(),
  scopeType: z.literal('RESELLER'),
  name: z.string(),
  status: z.literal('ACTIVE'),
});

export const dashboardDataScopeListApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z.array(dashboardDataScopeSchema),
  errors: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })).optional(),
  meta: z.object({ requestId: z.string() }).optional(),
});

export type DashboardDataScopeDto = z.infer<typeof dashboardDataScopeSchema>;
