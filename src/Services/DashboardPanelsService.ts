import { AppError } from '../Errors/AppError.js';
import type { CompanyContext } from '../Models/Common.js';
import {
  validPanelVisualizationConfig,
  type CreateDashboardPanelDto,
  type MoveDashboardPanelDto,
  type UpdateDashboardPanelDto,
} from '../Models/Dashboards/DashboardPanelDto.js';
import { DashboardPanelsRepository } from '../Repositories/Dashboards/DashboardPanelsRepository.js';
import { DashboardProcedureRepository } from '../Repositories/DashboardProcedures/DashboardProcedureRepository.js';
import { actorId as resolveActorId } from '../Repositories/StoredProcedures/ActorRepository.js';

function persistenceError(error: unknown): never {
  const message = error && typeof error === 'object' && 'sqlMessage' in error && typeof error.sqlMessage === 'string' ? error.sqlMessage : '';
  if (message.includes('VERSION_CONFLICT'))
    throw new AppError('El Panel fue modificado por otra operación.', { statusCode: 409, code: 'DASHBOARD_VERSION_CONFLICT' });
  if (message.includes('DASHBOARD_PANEL_NOT_FOUND'))
    throw new AppError('El Panel solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
  if (message.includes('DASHBOARD_TAB_NOT_FOUND')) throw new AppError('La Tab solicitada no existe.', { statusCode: 404, code: 'DASHBOARD_TAB_NOT_FOUND' });
  if (message.includes('DASHBOARD_NOT_FOUND')) throw new AppError('El Dashboard solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_NOT_FOUND' });
  if (message.includes('INVALID_DASHBOARD_PANEL_PROCEDURE'))
    throw new AppError(
      'La rutina de Panels de la base KindMetrics está desactualizada. Aplica DataBaseScripts/0011-dashboard-dummy-panels.sql a la base central kindmetrics y reintenta.',
      { statusCode: 503, code: 'DASHBOARD_PANEL_MIGRATION_REQUIRED' },
    );
  if (message.includes('INVALID_DASHBOARD_'))
    throw new AppError('Los datos del Panel o del layout no son válidos.', { statusCode: 400, code: 'INVALID_DASHBOARD_PANEL' });
  if (message.includes('DASHBOARD_PANEL_'))
    throw new AppError('La operación del Panel entra en conflicto con el layout o sus restricciones.', { statusCode: 409, code: 'DASHBOARD_PANEL_CONFLICT' });
  throw error;
}

export class DashboardPanelsService {
  constructor(
    private readonly repository = new DashboardPanelsRepository(),
    private readonly procedureRepository = new DashboardProcedureRepository(),
  ) {}

  private async validateProcedureMapping(company: CompanyContext, procedureGuid: string | null, procedureParams: unknown) {
    if (!procedureGuid) return;
    const procedure = await this.procedureRepository.get(company, procedureGuid, false);
    if (!procedure || procedure.status !== 'ACTIVE') {
      throw new AppError('El procedimiento asociado no existe o no está activo.', {
        statusCode: 400,
        code: 'DASHBOARD_PROCEDURE_NOT_ACTIVE',
      });
    }
    const schema = procedure.parametersSchema as { parameters?: Array<{ name: string; type: string; required: boolean }> };
    const mapping = procedureParams as { parameters?: Array<{ name: string; type: string; required: boolean }> } | null;
    const configured = mapping?.parameters ?? [];
    const schemaParameters = schema.parameters;
    const dataScopeParameters = schemaParameters?.filter(
      (parameter) => parameter.name.toLowerCase() === 'p_scope_id',
    ) ?? [];
    const expected = schemaParameters?.filter(
      (parameter) => parameter.name.toLowerCase() !== 'p_scope_id',
    );
    const configuredByName = new Map(configured.map((parameter) => [parameter.name, parameter]));
    const expectedNames = new Set((expected ?? []).map((parameter) => parameter.name));
    const issues: string[] = [];

    if (!mapping) {
      issues.push('Falta procedureParams.');
    } else if (!Array.isArray(expected)) {
      issues.push('El procedimiento autorizado no tiene un contrato de parámetros válido.');
    } else {
      if (dataScopeParameters.length > 1 || dataScopeParameters.some((parameter) => parameter.type !== 'INTEGER')) {
        issues.push('p_scope_id debe aparecer una sola vez y ser INTEGER.');
      }
      if (configured.some((parameter) => parameter.name.toLowerCase() === 'p_scope_id')) {
        issues.push('p_scope_id se proporciona automáticamente y no debe mapearse en el Panel.');
      }
      for (const parameter of expected) {
        const mapped = configuredByName.get(parameter.name);
        if (!mapped) {
          issues.push(`Falta ${parameter.name}.`);
          continue;
        }
        if (mapped.type !== parameter.type) {
          issues.push(`${parameter.name} debe tener type ${parameter.type}.`);
        }
        if (parameter.required && !mapped.required) {
          issues.push(`${parameter.name} debe tener required=true.`);
        }
      }
      for (const parameter of configured) {
        if (!expectedNames.has(parameter.name)) {
          issues.push(`${parameter.name} no existe en la firma autorizada.`);
        }
      }
    }

    if (issues.length > 0) {
      throw new AppError(`El mapeo de parámetros del Panel no coincide con el contrato autorizado: ${issues.join(' ')}`, {
        statusCode: 400,
        code: 'DASHBOARD_PANEL_PARAMETER_CONTRACT_MISMATCH',
        field: 'procedureParams.parameters',
      });
    }
  }

  async list(company: CompanyContext, dashboard: string, tab: string, filters: { status?: 'ACTIVE' | 'INACTIVE'; panelType?: string }, canManage: boolean) {
    try {
      return await this.repository.list(company, dashboard, tab, filters, canManage);
    } catch (error) {
      return persistenceError(error);
    }
  }
  async get(company: CompanyContext, dashboard: string, tab: string, panel: string, canManage: boolean) {
    try {
      const result = await this.repository.get(company, dashboard, tab, panel, canManage);
      if (!result) throw new AppError('El Panel solicitado no existe o no está disponible.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async create(company: CompanyContext, dashboard: string, tab: string, input: CreateDashboardPanelDto, userGuid: string) {
    try {
      await this.validateProcedureMapping(company, input.dashboardProcedureGuid ?? null, input.procedureParams);
      const actor = await resolveActorId(userGuid);
      const result = await this.repository.create(company, dashboard, tab, input, actor);
      if (!result) throw new AppError('No fue posible crear el Panel.', { code: 'DASHBOARD_PANEL_CREATE_FAILED' });
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async update(company: CompanyContext, dashboard: string, tab: string, panel: string, input: UpdateDashboardPanelDto, userGuid: string) {
    try {
      if (
        input.dashboardProcedureGuid !== undefined ||
        input.procedureParams !== undefined ||
        input.panelType !== undefined ||
        input.visualizationConfig !== undefined
      ) {
        const current = await this.repository.get(company, dashboard, tab, panel, true);
        if (!current) throw new AppError('El Panel solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
        const procedureGuid = input.dashboardProcedureGuid !== undefined ? input.dashboardProcedureGuid : current.dashboardProcedureGuid;
        const procedureParams = input.procedureParams !== undefined ? input.procedureParams : current.procedureParams;
        const panelType = input.panelType ?? current.panelType;
        const visualizationConfig = input.visualizationConfig !== undefined ? input.visualizationConfig : current.visualizationConfig;
        if (!validPanelVisualizationConfig(panelType, visualizationConfig)) {
          throw new AppError('La configuración de visualización no corresponde al tipo de Panel.', {
            statusCode: 400,
            code: 'INVALID_DASHBOARD_PANEL_VISUALIZATION',
          });
        }
        await this.validateProcedureMapping(company, procedureGuid, procedureParams);
      }
      const actor = await resolveActorId(userGuid);
      const result = await this.repository.update(company, dashboard, tab, panel, input, actor);
      if (!result) throw new AppError('El Panel solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async duplicate(company: CompanyContext, dashboard: string, tab: string, panel: string, userGuid: string) {
    try {
      const actor = await resolveActorId(userGuid);
      const result = await this.repository.duplicate(company, dashboard, tab, panel, actor);
      if (!result) throw new AppError('El Panel solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async move(company: CompanyContext, dashboard: string, tab: string, panel: string, input: MoveDashboardPanelDto, userGuid: string) {
    try {
      const actor = await resolveActorId(userGuid);
      const result = await this.repository.move(company, dashboard, tab, panel, input, actor);
      if (!result) throw new AppError('No fue posible mover el Panel.', { statusCode: 409, code: 'DASHBOARD_PANEL_MOVE_INVALID' });
      if (result.gridY !== input.gridY) {
        throw new AppError(
          'La rutina de movimiento de Panels está desactualizada. Aplica DataBaseScripts/0016-dashboard-panel-half-row-position.sql a la base central KindMetrics y reintenta.',
          { statusCode: 503, code: 'DASHBOARD_PANEL_LAYOUT_MIGRATION_REQUIRED' },
        );
      }
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async setStatus(
    company: CompanyContext,
    dashboard: string,
    tab: string,
    panel: string,
    input: { status: 'ACTIVE' | 'INACTIVE'; expectedVersion: number },
    userGuid: string,
  ) {
    try {
      const actor = await resolveActorId(userGuid);
      const result = await this.repository.setStatus(company, dashboard, tab, panel, input, actor);
      if (!result) throw new AppError('El Panel solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async delete(company: CompanyContext, dashboard: string, tab: string, panel: string) {
    try {
      if (!(await this.repository.delete(company, dashboard, tab, panel)))
        throw new AppError('El Panel solicitado no existe.', { statusCode: 404, code: 'DASHBOARD_PANEL_NOT_FOUND' });
    } catch (error) {
      if (error instanceof AppError) throw error;
      return persistenceError(error);
    }
  }
  async saveLayout(company: CompanyContext, dashboard: string, tab: string, panels: unknown, userGuid: string) {
    const includesFractionalLayout =
      Array.isArray(panels) &&
      panels.some((panel) => {
        if (typeof panel !== 'object' || panel === null) return false;
        return (
          ('gridY' in panel && typeof panel.gridY === 'number' && !Number.isInteger(panel.gridY)) ||
          ('gridH' in panel && typeof panel.gridH === 'number' && !Number.isInteger(panel.gridH)) ||
          ('minH' in panel && typeof panel.minH === 'number' && !Number.isInteger(panel.minH))
        );
      });
    try {
      const actor = await resolveActorId(userGuid);
      const saved = await this.repository.saveLayout(company, dashboard, tab, panels, actor);
      if (
        includesFractionalLayout &&
        Array.isArray(panels) &&
        panels.some((panel) => {
          if (typeof panel !== 'object' || panel === null || !('guid' in panel)) return false;
          const persisted = saved.find((item) => item.guid === panel.guid);
          if (!persisted) return true;
          return (
            ('gridY' in panel && typeof panel.gridY === 'number' && persisted.gridY !== panel.gridY) ||
            ('gridH' in panel && typeof panel.gridH === 'number' && persisted.gridH !== panel.gridH) ||
            ('minH' in panel && typeof panel.minH === 'number' && persisted.minH !== panel.minH)
          );
        })
      ) {
        throw new AppError(
          'La rutina de layout de Panels está desactualizada. Aplica DataBaseScripts/0016-dashboard-panel-half-row-position.sql a la base central KindMetrics y reintenta.',
          { statusCode: 503, code: 'DASHBOARD_PANEL_LAYOUT_MIGRATION_REQUIRED' },
        );
      }
      return saved;
    } catch (error) {
      const sqlMessage =
        error && typeof error === 'object' && 'sqlMessage' in error && typeof error.sqlMessage === 'string'
          ? error.sqlMessage
          : '';
      if (includesFractionalLayout && sqlMessage.includes('INVALID_DASHBOARD_PANEL_LAYOUT')) {
        throw new AppError(
          'La rutina de layout de Panels está desactualizada. Aplica DataBaseScripts/0016-dashboard-panel-half-row-position.sql a la base central KindMetrics y reintenta.',
          { statusCode: 503, code: 'DASHBOARD_PANEL_LAYOUT_MIGRATION_REQUIRED' },
        );
      }
      return persistenceError(error);
    }
  }
}
