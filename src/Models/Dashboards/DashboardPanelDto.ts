import { z } from 'zod';

const guid = z.string().uuid();
const expectedVersion = z.number().int().positive().max(4_294_967_295).safe();
const panelType = z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/);
const secretKey = /password|passwd|secret|token|credential|private.?key|api.?key/i;
const scopeIdSchema = z.union([
  z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .refine(
      (value) => /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n,
      'El ámbito de datos no es válido.',
    ),
]);

function validConfig(value: unknown): boolean {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return false;
  }
  if (serialized.length > 32_768) return false;
  const visit = (item: unknown, depth: number): boolean => {
    if (depth > 8) return false;
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (Array.isArray(item)) return item.length <= 500 && item.every((child) => visit(child, depth + 1));
    if (typeof item !== 'object') return false;
    return Object.entries(item).every(([key, child]) => !secretKey.test(key) && visit(child, depth + 1));
  };
  return visit(value, 0);
}

const configSchema = z
  .object({
    schemaVersion: z.literal(1),
    properties: z.record(z.string().max(100), z.unknown()),
  })
  .strict()
  .refine(validConfig, {
    message: 'La configuración excede los límites o contiene una propiedad sensible.',
  });

const procedureParameterSchema = z
  .object({
    name: z.string().regex(/^p_[a-z][a-z0-9_]{0,62}$/),
    type: z.enum(['STRING', 'NUMBER', 'INTEGER', 'BOOLEAN', 'DATE', 'DATETIME']),
    source: z.enum(['DASHBOARD_FILTER', 'STATIC', 'SYSTEM']),
    filter: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
      .optional(),
    value: z.union([z.string().max(2_000), z.number().finite(), z.boolean(), z.null()]).optional(),
    systemKey: z.enum(['companyGuid', 'companyId', 'userGuid']).optional(),
    required: z.boolean(),
  })
  .strict()
  .superRefine((parameter, context) => {
    if (parameter.source === 'DASHBOARD_FILTER' && !parameter.filter) {
      context.addIssue({ code: 'custom', path: ['filter'], message: 'El parámetro requiere un filtro de Dashboard.' });
    }
    if (parameter.source === 'STATIC' && parameter.value === undefined) {
      context.addIssue({ code: 'custom', path: ['value'], message: 'El parámetro STATIC requiere un valor fijo.' });
    }
    if (parameter.source === 'SYSTEM' && !parameter.systemKey) {
      context.addIssue({ code: 'custom', path: ['systemKey'], message: 'El parámetro SYSTEM requiere una clave de contexto.' });
    }
    if (parameter.source !== 'DASHBOARD_FILTER' && parameter.filter !== undefined) {
      context.addIssue({ code: 'custom', path: ['filter'], message: 'Solo DASHBOARD_FILTER admite mapeo de filtro.' });
    }
    if (parameter.source !== 'STATIC' && parameter.value !== undefined) {
      context.addIssue({ code: 'custom', path: ['value'], message: 'Solo STATIC admite un valor configurado.' });
    }
    if (parameter.source !== 'SYSTEM' && parameter.systemKey !== undefined) {
      context.addIssue({ code: 'custom', path: ['systemKey'], message: 'Solo SYSTEM admite claves de contexto.' });
    }
  });

const procedureParamsSchema = z
  .object({ schemaVersion: z.literal(1), parameters: z.array(procedureParameterSchema).max(64) })
  .strict()
  .refine((value) => new Set(value.parameters.map((parameter) => parameter.name)).size === value.parameters.length, {
    message: 'Los nombres de parámetros del procedimiento deben ser únicos.',
  });

const fieldName = z.string().trim().min(1).max(128);
const color = z.string().trim().min(1).max(40);
const hexColor = z.string().regex(/^#(?:[\da-fA-F]{3}|[\da-fA-F]{6})$/);
const thresholdSchema = z.object({ value: z.number().finite(), color }).strict();
const panelGridConditionSchema = z
  .object({
    expression: z.string().trim().min(1).max(512),
    operator: z.enum(['GT', 'GTE', 'LT', 'LTE', 'EQ', 'NE']),
    value: z.number().finite(),
    backgroundColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/)
      .optional(),
    textColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/)
      .optional(),
  })
  .strict()
  .refine((condition) => condition.backgroundColor || condition.textColor);
const panelGridCellSchema = z.discriminatedUnion('source', [
  z
    .object({
      id: z.string().min(1).max(64),
      title: z.string().max(100),
      source: z.literal('FIELD'),
      field: fieldName,
      format: z.enum(['text', 'number', 'currency', 'percent', 'duration', 'date', 'datetime']),
      decimals: z.number().int().min(0).max(6).optional(),
      unit: z.string().max(32).optional(),
      backgroundColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/)
        .optional(),
      textColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/)
        .optional(),
      conditions: z.array(panelGridConditionSchema).max(8).optional(),
    })
    .strict(),
  z
    .object({
      id: z.string().min(1).max(64),
      title: z.string().max(100),
      source: z.literal('FORMULA'),
      formula: z.string().trim().min(1).max(512),
      format: z.enum(['text', 'number', 'currency', 'percent', 'duration', 'date', 'datetime']),
      decimals: z.number().int().min(0).max(6).optional(),
      unit: z.string().max(32).optional(),
      backgroundColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/)
        .optional(),
      textColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?$/)
        .optional(),
      conditions: z.array(panelGridConditionSchema).max(8).optional(),
    })
    .strict(),
]);
const gaugeGridGaugeSchema = z.discriminatedUnion('source', [
  z
    .object({
      id: z.string().min(1).max(64),
      title: z.string().max(100),
      source: z.literal('FIELD'),
      field: fieldName,
      format: z.enum(['number', 'percent', 'duration']).default('number'),
      decimals: z.number().int().min(0).max(6).optional(),
      unit: z.string().max(32).optional(),
      minimum: z.number().finite().optional(),
      maximum: z.number().finite().optional(),
      defaultColor: color.optional(),
      thresholds: z.array(thresholdSchema).max(32).optional(),
    })
    .strict()
    .refine((gauge) => gauge.minimum === undefined || gauge.maximum === undefined || gauge.minimum < gauge.maximum, {
      path: ['maximum'],
      message: 'El mínimo del medidor debe ser menor que su máximo.',
    }),
  z
    .object({
      id: z.string().min(1).max(64),
      title: z.string().max(100),
      source: z.literal('FORMULA'),
      formula: z.string().trim().min(1).max(512),
      format: z.enum(['number', 'percent', 'duration']).default('number'),
      decimals: z.number().int().min(0).max(6).optional(),
      unit: z.string().max(32).optional(),
      minimum: z.number().finite().optional(),
      maximum: z.number().finite().optional(),
      defaultColor: color.optional(),
      thresholds: z.array(thresholdSchema).max(32).optional(),
    })
    .strict()
    .refine((gauge) => gauge.minimum === undefined || gauge.maximum === undefined || gauge.minimum < gauge.maximum, {
      path: ['maximum'],
      message: 'El mínimo del medidor debe ser menor que su máximo.',
    }),
]);

const visualizationPropertiesSchemas = {
  NUMBER: z
    .object({
      valueField: fieldName,
      title: z.string().max(200).optional(),
      unit: z.string().max(40).optional(),
      decimals: z.number().int().min(0).max(10).optional(),
      prefix: z.string().max(32).optional(),
      suffix: z.string().max(32).optional(),
      format: z.enum(['number', 'currency', 'percent', 'duration']).optional(),
      thresholds: z.array(thresholdSchema).max(32).optional(),
      colors: z.array(color).max(32).optional(),
    })
    .strict(),
  STAT: z.object({ valueField: fieldName }).passthrough(),
  TABLE: z
    .object({
      columns: z
        .array(
          z
            .object({
              field: fieldName,
              header: z.string().max(200).optional(),
              format: z.enum(['text', 'number', 'date', 'datetime', 'percent']).optional(),
              align: z.enum(['left', 'center', 'right']).optional(),
              visible: z.boolean().optional(),
            })
            .strict(),
        )
        .min(1)
        .max(256),
      pagination: z
        .object({ enabled: z.boolean(), pageSize: z.number().int().min(1).max(500) })
        .strict()
        .optional(),
      sorting: z
        .object({ enabled: z.boolean(), fields: z.array(fieldName).max(256) })
        .strict()
        .optional(),
      showHeader: z.boolean().optional(),
      frozenColumns: z.number().int().min(0).max(256).optional(),
      cellHeight: z.enum(['small', 'medium', 'large']).optional(),
      maxHeight: z.number().int().min(120).max(2000).optional(),
      minColumnWidth: z.number().int().min(60).max(2000).optional(),
      wrapText: z.boolean().optional(),
      columnAlignment: z.enum(['auto', 'left', 'center', 'right']).optional(),
    })
    .strict(),
  LINE: z
    .object({
      xField: fieldName,
      yFields: z.array(fieldName).min(1).max(32),
      series: z
        .array(z.object({ field: fieldName, name: z.string().max(100).optional(), color: color.optional(), unit: z.string().max(40).optional() }).strict())
        .max(32)
        .optional(),
      legend: z.boolean().optional(),
      xAxisFormat: z.string().max(40).optional(),
      yAxisFormat: z.string().max(40).optional(),
      labels: z.boolean().optional(),
      colors: z.array(color).max(32).optional(),
    })
    .strict(),
  BAR: z
    .object({
      xField: fieldName,
      yFields: z.array(fieldName).min(1).max(32),
      series: z
        .array(z.object({ field: fieldName, name: z.string().max(100).optional(), color: color.optional(), unit: z.string().max(40).optional() }).strict())
        .max(32)
        .optional(),
      legend: z.boolean().optional(),
      xAxisFormat: z.string().max(40).optional(),
      yAxisFormat: z.string().max(40).optional(),
      labels: z.boolean().optional(),
      colors: z.array(color).max(32).optional(),
      stacked: z.boolean().optional(),
      barStyle: z.enum(['green', 'purple', 'orange', 'custom']).optional(),
      barCustomColor: hexColor.optional(),
      barWidthPercent: z.number().int().min(10).max(100).optional(),
      barCategoryGapPercent: z.number().int().min(0).max(90).optional(),
      xAxisLabelRotate: z.number().int().min(0).max(90).optional(),
      barOrientation: z.enum(['vertical', 'horizontal']).optional(),
    })
    .strict()
    .refine((properties) => properties.barStyle !== 'custom' || properties.barCustomColor !== undefined, {
      path: ['barCustomColor'],
      message: 'El estilo personalizado requiere un color.',
    }),
  TIME_SERIES: z
    .object({
      xField: fieldName,
      yFields: z.array(fieldName).min(1).max(32),
      series: z
        .array(
          z
            .object({
              field: fieldName,
              name: z.string().max(100).optional(),
              color: color.optional(),
              unit: z.string().max(40).optional(),
            })
            .strict(),
        )
        .max(32)
        .optional(),
      legend: z.boolean().optional(),
      xAxisFormat: z.enum(['date', 'time', 'date_time', 'datetime']).optional(),
      chartMode: z.enum(['lines', 'bars', 'points', 'step_fills']).optional(),
      interpolation: z.enum(['linear', 'smooth', 'step-start', 'step-end']).optional(),
      lineWidth: z.number().int().min(0).max(10).optional(),
      fillOpacity: z.number().int().min(0).max(100).optional(),
      gradientMode: z.enum(['none', 'opacity', 'horizontal', 'scheme']).optional(),
      lineStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
      barWidthPercent: z.number().int().min(10).max(100).optional(),
      barCategoryGapPercent: z.number().int().min(0).max(90).optional(),
      xAxisLabelRotate: z.number().int().min(0).max(90).optional(),
      pointSize: z.number().int().min(2).max(20).optional(),
      stacked: z.boolean().optional(),
    })
    .strict(),
  PIE: z
    .object({
      categoryField: fieldName.optional(),
      valueField: fieldName,
      fields: z.array(fieldName).min(1).max(32).optional(),
      showMode: z.enum(['calculate', 'all_values']).optional(),
      limit: z.number().int().min(1).max(5_000).optional(),
      pieType: z.enum(['pie', 'donut']).optional(),
      sliceSorting: z.enum(['none', 'ascending', 'descending']).optional(),
      pieLabels: z
        .array(z.enum(['name', 'value', 'percent']))
        .max(3)
        .optional(),
      labelPosition: z.enum(['inside', 'outside']).optional(),
      legendPosition: z.enum(['top', 'bottom', 'left', 'right']).optional(),
      tooltipMode: z.enum(['single', 'all', 'hidden']).optional(),
      tooltipMaxWidth: z.number().int().min(100).max(1_000).optional(),
      legend: z.boolean().optional(),
      labels: z.boolean().optional(),
      showPercentages: z.boolean().optional(),
      colors: z.array(color).max(64).optional(),
    })
    .strict(),

  GAUGE: z
    .object({
      valueField: fieldName.optional(),
      valueFields: z.array(fieldName).min(1).max(48).optional(),
      minimum: z.number().finite().optional(),
      maximum: z.number().finite().optional(),
      unit: z.string().max(40).optional(),
      thresholds: z.array(thresholdSchema).max(32).optional(),
    })
    .strict()
    .refine((properties) => properties.valueField !== undefined || (properties.valueFields?.length ?? 0) > 0, {
      path: ['valueFields'],
      message: 'Selecciona al menos un campo numérico.',
    })
    .refine((properties) => properties.valueFields === undefined || new Set(properties.valueFields).size === properties.valueFields.length, {
      path: ['valueFields'],
      message: 'Los campos seleccionados deben ser únicos.',
    })
    .refine((properties) => properties.minimum === undefined || properties.maximum === undefined || properties.minimum < properties.maximum),
  HEATMAP: z
    .object({
      xField: fieldName,
      yField: fieldName,
      valueField: fieldName,
      colorScale: z.array(color).min(2).max(16).optional(),
    })
    .strict(),
  MAP: z
    .object({
      latitudeField: fieldName,
      longitudeField: fieldName,
      labelField: fieldName.optional(),
      valueField: fieldName.optional(),
      marker: z
        .object({ color: color.optional(), size: z.number().int().min(1).max(64).optional(), cluster: z.boolean().optional() })
        .strict()
        .optional(),
    })
    .strict(),
  GAUGE_GRID: z
    .object({
      columns: z.number().int().min(1).max(12),
      rows: z.number().int().min(1).max(8),
      design: z.enum(['arc', 'ring']).optional(),
      orientation: z.enum(['auto', 'horizontal', 'vertical']).optional(),
      barWidthFactor: z.number().finite().min(0.1).max(1).optional(),
      segments: z.number().int().min(1).max(100).optional(),
      segmentSpacing: z.number().finite().min(0).max(1).optional(),
      textMode: z.enum(['auto', 'value', 'name', 'value_and_name', 'none']).optional(),
      minimum: z.number().finite().optional(),
      maximum: z.number().finite().optional(),
      neutralValue: z.number().finite().optional(),
      unit: z.string().max(40).optional(),
      defaultColor: color.optional(),
      showSparkline: z.boolean().optional(),
      showThresholds: z.boolean().optional(),
      showLabels: z.boolean().optional(),
      gradient: z.boolean().optional(),
      barGlow: z.boolean().optional(),
      centerGlow: z.boolean().optional(),
      gauges: z.array(gaugeGridGaugeSchema).min(1).max(48),
    })
    .strict()
    .refine(
      (properties) =>
        properties.gauges.length === properties.columns * properties.rows &&
        new Set(properties.gauges.map((gauge) => gauge.id)).size === properties.gauges.length &&
        (properties.minimum === undefined || properties.maximum === undefined || properties.minimum < properties.maximum) &&
        (properties.neutralValue === undefined || properties.minimum === undefined || properties.neutralValue >= properties.minimum) &&
        (properties.neutralValue === undefined || properties.maximum === undefined || properties.neutralValue < properties.maximum) &&
        properties.gauges.every((gauge) => {
          const minimum = gauge.minimum ?? properties.neutralValue ?? properties.minimum;
          const maximum = gauge.maximum ?? properties.maximum;
          return minimum === undefined || maximum === undefined || minimum < maximum;
        }),
    ),
  TEXT: z
    .object({
      content: z
        .string()
        .max(20_000)
        .refine((value) => !/[<>]/.test(value)),
      format: z.literal('plain').default('plain'),
    })
    .strict(),
  PANEL: z
    .object({
      columns: z.number().int().min(1).max(12),
      rows: z.number().int().min(1).max(8),
      cells: z.array(panelGridCellSchema).min(1).max(48),
    })
    .strict()
    .refine(
      (properties) =>
        properties.cells.length === properties.columns * properties.rows && new Set(properties.cells.map((cell) => cell.id)).size === properties.cells.length,
    ),
} as const;

export function validPanelVisualizationConfig(panelTypeName: string, config: z.infer<typeof configSchema> | null | undefined): boolean {
  const parsedConfig = configSchema.safeParse(config);
  if (!parsedConfig.success) return false;
  const knownSchema = visualizationPropertiesSchemas[panelTypeName as keyof typeof visualizationPropertiesSchemas];
  return knownSchema ? knownSchema.safeParse(parsedConfig.data.properties).success : true;
}

const procedureAssociationSchema = (panel: { panelType: string; dashboardProcedureGuid?: string | null; procedureParams?: unknown }) => {
  if (panel.panelType === 'TEXT' || !panel.dashboardProcedureGuid) return true;
  return procedureParamsSchema.safeParse(panel.procedureParams).success;
};

const gridSchema = z
  .object({
    gridX: z.number().int().min(0).max(12),
    gridY: z.number().min(0).max(100_000).multipleOf(0.5),
    gridW: z.number().int().min(1).max(12),
    gridH: z.number().min(0.5).max(100_000).multipleOf(0.5),
  })
  .strict()
  .refine((grid) => grid.gridX + grid.gridW <= 12, {
    message: 'El panel excede el ancho de 12 columnas.',
  });

export const dashboardPanelParamsSchema = z.object({
  dashboardGuid: guid,
  tabGuid: guid,
  panelGuid: guid.optional(),
});

export const dashboardPanelGuidParamsSchema = z.object({
  dashboardGuid: guid,
  tabGuid: guid,
  panelGuid: guid,
});

export const dashboardPanelListQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  panelType: panelType.optional(),
});

export const executeDashboardPanelSchema = z
  .object({
    panelName: z.string().trim().min(1).max(160).optional(),
    scope_id: scopeIdSchema.nullable().optional(),
    dataScopeId: scopeIdSchema.nullable().optional(),
    filters: z
      .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.union([z.string().max(2_000), z.number().finite(), z.boolean(), z.null()]))
      .default({}),
  })
  .strict()
  .refine((request) => !(request.scope_id !== undefined && request.dataScopeId !== undefined), {
    message: 'Envía solo scope_id.',
    path: ['scope_id'],
  })
  .refine((request) => Object.keys(request.filters).length <= 64 && JSON.stringify(request.filters).length <= 32_768, {
    message: 'La cantidad o tamaño de los filtros excede el límite permitido.',
    path: ['filters'],
  });

export const dashboardPanelExecutionResponseSchema = z.object({
  panelGuid: guid,
  panelType,
  procedureName: z.string().nullable(),
  columns: z.array(z.object({ name: z.string(), type: z.string() }).strict()),
  rows: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number().int().nonnegative(),
  executionTimeMs: z.number().int().nonnegative(),
  executedAt: z.string().datetime(),
});

export const dashboardPanelExecutionApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: dashboardPanelExecutionResponseSchema.nullable(),
  errors: z.array(
    z.object({
      code: z.string(),
      message: z.string(),
      field: z.string().optional(),
      context: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  meta: z.object({ requestId: z.string() }),
});

export const createDashboardPanelSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(20_000).nullable().optional(),
    panelType,
    dashboardProcedureGuid: guid.nullable().optional(),
    procedureParams: procedureParamsSchema.optional(),
    executionTimeoutSeconds: z.number().int().min(1).max(300).default(30),
    ...gridSchema.shape,
    minW: z.number().int().min(1).max(12).default(2),
    minH: z.number().int().min(1).max(100_000).default(2),
    maxW: z.number().int().min(1).max(12).nullable().optional(),
    maxH: z.number().int().min(1).max(100_000).nullable().optional(),
    sortOrder: z.number().int().nonnegative().max(4_294_967_295).default(0),
    isCollapsed: z.boolean().default(false),
    isLocked: z.boolean().default(false),
    isVisible: z.boolean().default(true),
    isResizable: z.boolean().default(true),
    isDraggable: z.boolean().default(true),
    visualizationConfig: configSchema.nullable().optional(),
    queryConfig: configSchema.nullable().optional(),
    displayConfig: configSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (panel) =>
      panel.gridX + panel.gridW <= 12 &&
      Number.isInteger(panel.gridH) &&
      panel.gridW >= panel.minW &&
      panel.gridH >= panel.minH &&
      (panel.maxW == null || panel.gridW <= panel.maxW) &&
      (panel.maxH == null || panel.gridH <= panel.maxH),
    {
      message: 'Las dimensiones del panel no respetan sus límites min/max.',
    },
  )
  .refine(procedureAssociationSchema, {
    path: ['dashboardProcedureGuid'],
    message: 'Los Paneles que ejecutan datos requieren un procedimiento autorizado y su definición de parámetros.',
  })
  .refine((panel) => validPanelVisualizationConfig(panel.panelType, panel.visualizationConfig), {
    path: ['visualizationConfig'],
    message: 'La configuración de visualización no corresponde al tipo de Panel.',
  });

export const updateDashboardPanelSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(20_000).nullable().optional(),
    panelType: panelType.optional(),
    dashboardProcedureGuid: guid.nullable().optional(),
    procedureParams: procedureParamsSchema.nullable().optional(),
    executionTimeoutSeconds: z.number().int().min(1).max(300).optional(),
    isCollapsed: z.boolean().optional(),
    isLocked: z.boolean().optional(),
    isVisible: z.boolean().optional(),
    isResizable: z.boolean().optional(),
    isDraggable: z.boolean().optional(),
    visualizationConfig: configSchema.nullable().optional(),
    queryConfig: configSchema.nullable().optional(),
    displayConfig: configSchema.nullable().optional(),
    expectedVersion,
  })
  .strict()
  .refine((panel) => Object.keys(panel).some((key) => key !== 'expectedVersion'), {
    message: 'Debe proporcionar al menos una propiedad para actualizar.',
  })
  .refine(
    (panel) =>
      panel.panelType === undefined ||
      panel.panelType === 'TEXT' ||
      panel.dashboardProcedureGuid === undefined ||
      panel.dashboardProcedureGuid === null ||
      panel.procedureParams != null,
    {
      path: ['dashboardProcedureGuid'],
      message: 'Al cambiar a un Panel con datos se requiere un procedimiento autorizado y su definición de parámetros.',
    },
  )
  .refine(
    (panel) =>
      panel.panelType === undefined || panel.visualizationConfig === undefined || validPanelVisualizationConfig(panel.panelType, panel.visualizationConfig),
    {
      path: ['visualizationConfig'],
      message: 'La configuración de visualización no corresponde al tipo de Panel.',
    },
  );

export const duplicateDashboardPanelSchema = z.object({}).strict().default({});

export const moveDashboardPanelSchema = z
  .object({
    targetTabGuid: guid,
    gridX: z.number().int().min(0).max(11),
    gridY: z.number().min(0).max(100_000).multipleOf(0.5),
    expectedVersion,
  })
  .strict();

export const setDashboardPanelStatusSchema = z
  .object({
    status: z.enum(['ACTIVE', 'INACTIVE']),
    expectedVersion,
  })
  .strict();

export const saveDashboardPanelLayoutSchema = z
  .object({
    panels: z
      .array(
        z
          .object({
            guid,
            gridX: gridSchema.shape.gridX,
            gridY: z.number().min(0).max(100_000).multipleOf(0.5),
            gridW: gridSchema.shape.gridW,
            gridH: gridSchema.shape.gridH,
            minH: z.number().min(0.5).multipleOf(0.5).optional(),
            expectedVersion,
          })
          .strict()
          .refine((panel) => panel.minH === undefined || panel.minH <= panel.gridH, {
            message: 'El mínimo de altura del Panel no puede superar su altura actual.',
          }),
      )
      .max(500),
  })
  .strict()
  .refine((layout) => new Set(layout.panels.map((panel) => panel.guid)).size === layout.panels.length, {
    message: 'El layout contiene GUIDs duplicados.',
  })
  .refine((layout) => layout.panels.every((panel) => panel.gridX + panel.gridW <= 12), {
    message: 'Un panel excede el ancho de 12 columnas.',
  })
  .refine(
    (layout) =>
      layout.panels.every((a, index) =>
        layout.panels
          .slice(index + 1)
          .every((b) => a.gridX >= b.gridX + b.gridW || a.gridX + a.gridW <= b.gridX || a.gridY >= b.gridY + b.gridH || a.gridY + a.gridH <= b.gridY),
      ),
    {
      message: 'El layout contiene paneles superpuestos.',
    },
  );

export const dashboardPanelResponseSchema = z.object({
  id: z.number().int().positive().safe(),
  guid,
  tabId: z.number().int().positive().safe(),
  title: z.string(),
  description: z.string().nullable(),
  panelType,
  dashboardProcedureGuid: guid.nullable(),
  procedureParams: procedureParamsSchema.nullable(),
  executionTimeoutSeconds: z.number().int().positive().max(300),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  gridX: z.number().int().nonnegative().safe(),
  gridY: z.number().nonnegative().max(100_000).multipleOf(0.5),
  gridW: z.number().int().positive().safe(),
  gridH: z.number().positive().max(100_000).multipleOf(0.5),
  minW: z.number().int().positive().safe(),
  minH: z.number().positive().max(100_000).multipleOf(0.5),
  maxW: z.number().int().positive().safe().nullable(),
  maxH: z.number().int().positive().safe().nullable(),
  sortOrder: z.number().int().nonnegative().safe(),
  isCollapsed: z.boolean(),
  isLocked: z.boolean(),
  isVisible: z.boolean(),
  isResizable: z.boolean(),
  isDraggable: z.boolean(),
  visualizationConfig: configSchema.nullable(),
  queryConfig: configSchema.nullable(),
  displayConfig: configSchema.nullable(),
  version: z.number().int().positive().safe(),
  createdAt: z.string().datetime(),
  createdBy: z.number().int().positive().safe(),
  updatedAt: z.string().datetime().nullable(),
  updatedBy: z.number().int().positive().safe().nullable(),
});

const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  field: z.string().optional(),
  context: z.record(z.string(), z.unknown()).optional(),
});

export const dashboardPanelApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: dashboardPanelResponseSchema.nullable(),
  errors: z.array(apiErrorSchema),
  meta: z.object({ requestId: z.string() }),
});

export const dashboardPanelListApiResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z.array(dashboardPanelResponseSchema).nullable(),
  errors: z.array(apiErrorSchema),
  meta: z.object({ requestId: z.string() }),
});

export type CreateDashboardPanelDto = z.infer<typeof createDashboardPanelSchema>;
export type UpdateDashboardPanelDto = z.infer<typeof updateDashboardPanelSchema>;
export type MoveDashboardPanelDto = z.infer<typeof moveDashboardPanelSchema>;
export type DashboardPanelResponseDto = z.infer<typeof dashboardPanelResponseSchema>;
