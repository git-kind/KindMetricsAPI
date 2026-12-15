import { z } from 'zod';

export const companyDashboardParamsSchema = z.object({
  companyId: z.coerce.number().int().positive().safe(),
});

export const companyDashboardItemParamsSchema = companyDashboardParamsSchema.extend({
  dashboardId: z.coerce.number().int().positive().safe(),
});

export const companyDashboardListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
});

export const companyDashboardSummarySchema = z.object({
  id: z.number().int().positive().safe(),
  guid: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.string().nullable(),
  hasAccess: z.boolean(),
  resourceCount: z.number().int().nonnegative(),
  tabCount: z.number().int().nonnegative(),
  resourceWarnings: z
    .array(
      z.object({
        type: z.enum(['TABLE', 'VIEW', 'PROCEDURE']),
        name: z.string(),
        message: z.string(),
      }),
    )
    .optional(),
});

export type CompanyDashboardSummary = z.infer<typeof companyDashboardSummarySchema>;
