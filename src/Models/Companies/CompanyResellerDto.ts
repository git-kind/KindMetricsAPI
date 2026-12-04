import { z } from 'zod';
import type { ApiResponse } from '../ApiResponse.js';

export const companyResellerStatusSchema = z.enum(['activo', 'inactivo']);
export const dataScopeTypeSchema = z.enum(['INTERNAL', 'RESELLER']);

export const companyResellerParamsSchema = z.object({
  companyId: z.coerce.number().int().positive().safe(),
  resellerGuid: z.string().uuid().optional(),
});

export const createCompanyResellerSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    scope_type: dataScopeTypeSchema.default('RESELLER'),
    status: companyResellerStatusSchema.default('activo'),
  })
  .strict();

export const updateCompanyResellerSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    scope_type: dataScopeTypeSchema.optional(),
    status: companyResellerStatusSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe proporcionar al menos un campo para actualizar.',
  });

export const companyResellerResponseSchema = z
  .object({
    guid: z.string().uuid(),
    company_id: z.number().int().positive(),
    scope_type: z.enum(['INTERNAL', 'RESELLER']),
    name: z.string(),
    created_at: z.string().datetime(),
    status: companyResellerStatusSchema,
  })
  .strict();

export interface CompanyResellerDto {
  guid: string;
  company_id: number;
  scope_type: z.infer<typeof dataScopeTypeSchema>;
  name: string;
  created_at: string;
  status: 'activo' | 'inactivo';
}

export type CreateCompanyResellerInput = z.infer<typeof createCompanyResellerSchema>;
export type UpdateCompanyResellerInput = z.infer<typeof updateCompanyResellerSchema>;
export type CompanyResellerApiResponse<T> = ApiResponse<T>;
