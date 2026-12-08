import { z } from 'zod';

export const userCompanyResellerAccessParamsSchema = z.object({
  userGuid: z.string().uuid(),
  companyId: z.coerce.number().int().positive().safe(),
});

export const updateUserCompanyResellerAccessSchema = z
  .object({
    resellerIds: z.array(z.number().int().positive().safe()).max(500),
  })
  .strict();

export interface UserCompanyResellerDto {
  id: number;
  name: string;
  scope_type: 'INTERNAL' | 'RESELLER';
  status: 'activo' | 'inactivo';
}

export interface UserCompanyResellerAccessDto {
  resellers: UserCompanyResellerDto[];
  resellerIds: number[];
}

const resellerSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  scope_type: z.enum(['INTERNAL', 'RESELLER']),
  status: z.enum(['activo', 'inactivo']),
});

const accessSchema = z.object({
  resellers: z.array(resellerSchema),
  resellerIds: z.array(z.number().int().positive()),
});

const apiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: accessSchema.nullable(),
  errors: z.array(
    z.object({
      code: z.string(),
      message: z.string(),
      field: z.string().optional(),
    }),
  ),
  meta: z.object({ requestId: z.string() }),
});

export const userCompanyResellerAccessApiResponseSchema = apiResponseSchema;
