import { z } from 'zod';

const guid = z.string().uuid();
const resourceName = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_$]{0,127}$/);
const expectedVersion = z.number().int().positive().max(4_294_967_295).safe();
const dataType = z.enum(['STRING', 'NUMBER', 'INTEGER', 'BOOLEAN', 'DATE', 'DATETIME']);

const tableDefinition = z
  .object({
    fields: z
      .array(
        z
          .object({
            name: z
              .string()
              .trim()
              .regex(/^[A-Za-z][A-Za-z0-9_$]{0,63}$/),
            columnType: z
              .string()
              .trim()
              .regex(/^[A-Za-z][A-Za-z0-9]*(?:\(\d+(?:,\s*\d+)?\))?(?:\s+UNSIGNED)?$/i),
            nullable: z.boolean().default(true),
            defaultValue: z.union([z.string().max(1_000), z.number(), z.boolean(), z.null()]).optional(),
            primaryKey: z.boolean().default(false),
            autoIncrement: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1)
      .max(256),
    indexes: z
      .array(
        z
          .object({
            name: z
              .string()
              .trim()
              .regex(/^[A-Za-z][A-Za-z0-9_$]{0,63}$/),
            columns: z
              .array(
                z
                  .string()
                  .trim()
                  .regex(/^[A-Za-z][A-Za-z0-9_$]{0,63}$/),
              )
              .min(1)
              .max(64),
            unique: z.boolean().default(false),
          })
          .strict(),
      )
      .max(64)
      .default([]),
  })
  .strict()
  .superRefine((definition, context) => {
    const fieldNames = new Set(definition.fields.map((field) => field.name.toLowerCase()));
    if (fieldNames.size !== definition.fields.length) {
      context.addIssue({ code: 'custom', message: 'Los nombres de campos deben ser únicos.', path: ['fields'] });
    }
    definition.indexes.forEach((index, indexPosition) => {
      if (index.columns.some((column) => !fieldNames.has(column.toLowerCase()))) {
        context.addIssue({
          code: 'custom',
          message: 'Todos los campos del índice deben existir en la tabla.',
          path: ['indexes', indexPosition, 'columns'],
        });
      }
    });
  });

const tableDdlDefinition = z
  .object({
    ddl: z
      .string()
      .trim()
      .min(1)
      .max(200_000)
      .regex(/^\s*CREATE\s+TABLE\b/i),
  })
  .strict();

const procedureParameters = z
  .object({
    schemaVersion: z.literal(1),
    parameters: z
      .array(
        z
          .object({
            name: z.string().regex(/^p_[a-z][a-z0-9_]{0,62}$/),
            type: dataType,
            required: z.boolean(),
          })
          .strict(),
      )
      .max(64),
  })
  .strict()
  .refine((value) => new Set(value.parameters.map((parameter) => parameter.name)).size === value.parameters.length, {
    message: 'Los nombres de parámetros deben ser únicos.',
  });

const resultSchema = z
  .object({
    schemaVersion: z.literal(1),
    columns: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(128),
            type: dataType,
          })
          .strict(),
      )
      .max(256),
  })
  .strict()
  .refine((value) => new Set(value.columns.map((column) => column.name)).size === value.columns.length, {
    message: 'Los nombres de columnas de salida deben ser únicos.',
  });

const viewDefinition = z.object({ sql: z.string().trim().min(1).max(200_000) }).strict();
const procedureDefinition = z
  .object({
    sql: z.string().trim().min(1).max(200_000),
    parametersSchema: procedureParameters,
    resultSchema,
    exampleOutput: z
      .array(z.record(z.string(), z.unknown()))
      .max(100)
      .optional(),
    executionTimeoutSeconds: z.number().int().min(1).max(300).default(30),
  })
  .strict();

export const dashboardResourceParamsSchema = z.object({ dashboardGuid: guid });
export const dashboardResourceGuidParamsSchema = z.object({ dashboardGuid: guid, resourceGuid: guid });
export const dashboardTabResourcesParamsSchema = z.object({ dashboardGuid: guid, tabGuid: guid });
export const dashboardResourceListQuerySchema = z
  .object({
    type: z.enum(['TABLE', 'VIEW', 'PROCEDURE']).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .strict();

export const dashboardResourceDefinitionSchema = z.union([
  tableDdlDefinition,
  tableDefinition,
  viewDefinition,
  procedureDefinition,
]);

export const createDashboardResourceSchema = z
  .object({
    type: z.enum(['TABLE', 'VIEW', 'PROCEDURE']),
    name: resourceName,
    description: z.string().max(20_000).nullable().optional(),
    definition: dashboardResourceDefinitionSchema,
  })
  .strict()
  .superRefine((resource, context) => {
    const valid =
      (resource.type === 'TABLE' &&
        ('ddl' in resource.definition || 'fields' in resource.definition)) ||
      (resource.type === 'VIEW' && 'sql' in resource.definition && !('parametersSchema' in resource.definition)) ||
      (resource.type === 'PROCEDURE' && 'parametersSchema' in resource.definition);
    if (!valid) {
      context.addIssue({ code: 'custom', message: 'La definición no corresponde al tipo de recurso.', path: ['definition'] });
    }
  });

export const updateDashboardResourceSchema = z
  .object({
    name: resourceName.optional(),
    description: z.string().max(20_000).nullable().optional(),
    definition: dashboardResourceDefinitionSchema.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    expectedVersion,
  })
  .strict()
  .refine((resource) => Object.keys(resource).some((key) => key !== 'expectedVersion'), {
    message: 'Debe proporcionar al menos una propiedad para actualizar.',
  });

export const deleteDashboardResourceQuerySchema = z.object({ expectedVersion }).strict();
export const replaceDashboardTabResourcesSchema = z
  .object({ resourceGuids: z.array(guid).max(500) })
  .strict()
  .refine((value) => new Set(value.resourceGuids).size === value.resourceGuids.length, {
    message: 'La lista contiene recursos duplicados.',
  });

export const dashboardResourceResponseSchema = z.object({
  id: z.number().int().positive().safe(),
  guid,
  dashboardGuid: guid,
  type: z.enum(['TABLE', 'VIEW', 'PROCEDURE']),
  name: resourceName,
  description: z.string().nullable(),
  definition: z.unknown(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  version: z.number().int().positive().safe(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime().nullable(),
});

export const dashboardResourceApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: dashboardResourceResponseSchema.nullable(),
  errors: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })),
  meta: z.object({ requestId: z.string() }),
});

export const dashboardResourceListApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z.array(dashboardResourceResponseSchema).nullable(),
  errors: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })),
  meta: z.object({ requestId: z.string() }),
});

const dashboardTabPanelProcedureSchema = z.object({
  guid,
  procedureName: z.string().regex(/^sp_dash_[A-Za-z0-9_]{1,112}$/),
  description: z.string().nullable(),
  parametersSchema: procedureParameters,
  resultSchema,
  status: z.literal('ACTIVE'),
  executionTimeoutSeconds: z.number().int().positive().max(300),
  version: z.number().int().positive().safe(),
});

export const dashboardTabPanelProcedureListApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z.array(dashboardTabPanelProcedureSchema).nullable(),
  errors: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })),
  meta: z.object({ requestId: z.string() }),
});

export type CreateDashboardResourceDto = z.infer<typeof createDashboardResourceSchema>;
export type UpdateDashboardResourceDto = z.infer<typeof updateDashboardResourceSchema>;
export type ReplaceDashboardTabResourcesDto = z.infer<typeof replaceDashboardTabResourcesSchema>;
