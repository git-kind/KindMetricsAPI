import { AppError } from '../Errors/AppError.js';
import type { CompanyContext } from '../Models/Common.js';
import type { CreateDashboardResourceDto, ReplaceDashboardTabResourcesDto, UpdateDashboardResourceDto } from '../Models/Dashboards/DashboardResourceDto.js';
import { actorId as resolveActorId } from '../Repositories/StoredProcedures/ActorRepository.js';
import { DashboardResourcesRepository } from '../Repositories/Dashboards/DashboardResourcesRepository.js';
import { DashboardProceduresService } from './DashboardProceduresService.js';

function resourceError(error: unknown): never {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (code === 'ER_DUP_ENTRY') {
    throw new AppError('Ya existe un recurso con ese nombre y tipo en este Dashboard.', {
      statusCode: 409,
      code: 'DASHBOARD_RESOURCE_NAME_CONFLICT',
      cause: error,
    });
  }
  throw error;
}

export class DashboardResourcesService {
  constructor(
    private readonly repository = new DashboardResourcesRepository(),
    private readonly dashboardProcedures = new DashboardProceduresService(),
  ) {}

  async list(company: CompanyContext, dashboardGuid: string, type?: string, status?: string) {
    try {
      return await this.repository.list(company, dashboardGuid, type, status);
    } catch (error) {
      return resourceError(error);
    }
  }

  async get(company: CompanyContext, dashboardGuid: string, resourceGuid: string) {
    const resource = await this.repository.get(company, dashboardGuid, resourceGuid);
    if (!resource) {
      throw new AppError('El recurso del Dashboard no existe.', {
        statusCode: 404,
        code: 'DASHBOARD_RESOURCE_NOT_FOUND',
      });
    }
    return resource;
  }

  async create(company: CompanyContext, dashboardGuid: string, input: CreateDashboardResourceDto, userGuid: string) {
    try {
      const actor = await resolveActorId(userGuid);
      const resource = await this.repository.create(company, dashboardGuid, input, actor);
      if (!resource) {
        throw new AppError('El Dashboard no existe.', { statusCode: 404, code: 'DASHBOARD_NOT_FOUND' });
      }
      return resource;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return resourceError(error);
    }
  }

  async update(company: CompanyContext, dashboardGuid: string, resourceGuid: string, input: UpdateDashboardResourceDto, userGuid: string) {
    try {
      const actor = await resolveActorId(userGuid);
      const current = await this.repository.get(company, dashboardGuid, resourceGuid);
      if (!current) {
        throw new AppError('El recurso del Dashboard no existe.', {
          statusCode: 404,
          code: 'DASHBOARD_RESOURCE_NOT_FOUND',
        });
      }
      if (
        input.definition !== undefined &&
        ((current.type === 'TABLE' &&
          !('ddl' in input.definition || 'fields' in input.definition)) ||
          (current.type === 'VIEW' && (!('sql' in input.definition) || 'parametersSchema' in input.definition)) ||
          (current.type === 'PROCEDURE' && !('parametersSchema' in input.definition)))
      ) {
        throw new AppError('La definición debe conservar el tipo original del recurso.', {
          statusCode: 400,
          code: 'DASHBOARD_RESOURCE_TYPE_IMMUTABLE',
          field: 'definition',
        });
      }
      const resource = await this.repository.update(company, dashboardGuid, resourceGuid, input, actor);
      if (!resource) {
        throw new AppError('El recurso del Dashboard no existe.', {
          statusCode: 404,
          code: 'DASHBOARD_RESOURCE_NOT_FOUND',
        });
      }
      if (resource.version !== input.expectedVersion + 1) {
        throw new AppError('El recurso fue modificado por otra operación.', {
          statusCode: 409,
          code: 'DASHBOARD_RESOURCE_VERSION_CONFLICT',
        });
      }
      return resource;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return resourceError(error);
    }
  }

  async delete(company: CompanyContext, dashboardGuid: string, resourceGuid: string, expectedVersion: number) {
    let result: Awaited<ReturnType<DashboardResourcesRepository['delete']>>;
    try {
      result = await this.repository.delete(company, dashboardGuid, resourceGuid, expectedVersion);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code === 'ER_ROW_IS_REFERENCED_2') {
        throw new AppError('No se puede eliminar el recurso mientras esté asignado a una pestaña.', {
          statusCode: 409,
          code: 'DASHBOARD_RESOURCE_IN_USE',
          cause: error,
        });
      }
      return resourceError(error);
    }
    if (result === 'not-found') {
      throw new AppError('El recurso del Dashboard no existe.', { statusCode: 404, code: 'DASHBOARD_RESOURCE_NOT_FOUND' });
    }
    if (result === 'version-conflict') {
      throw new AppError('El recurso fue modificado por otra operación.', {
        statusCode: 409,
        code: 'DASHBOARD_RESOURCE_VERSION_CONFLICT',
      });
    }
    if (result === 'in-use') {
      throw new AppError('No se puede eliminar el recurso mientras esté asignado a una pestaña.', {
        statusCode: 409,
        code: 'DASHBOARD_RESOURCE_IN_USE',
      });
    }
  }

  async listTabProcedures(company: CompanyContext, dashboardGuid: string, tabGuid: string) {
    return this.repository.listTabProcedures(company, dashboardGuid, tabGuid);
  }

  async listTabPanelProcedures(
    company: CompanyContext,
    dashboardGuid: string,
    tabGuid: string,
    userGuid: string,
  ) {
    await this.dashboardProcedures.list(
      { ...company, code: 'k1ndt3ch' },
      userGuid,
    );
    return this.repository.listTabPanelProcedures(company, dashboardGuid, tabGuid);
  }

  async replaceTabProcedures(company: CompanyContext, dashboardGuid: string, tabGuid: string, input: ReplaceDashboardTabResourcesDto, userGuid: string) {
    const actor = await resolveActorId(userGuid);
    const result = await this.repository.replaceTabProcedures(company, dashboardGuid, tabGuid, input, actor);
    if (result === undefined) {
      throw new AppError('La pestaña no existe en el Dashboard indicado.', {
        statusCode: 404,
        code: 'DASHBOARD_TAB_NOT_FOUND',
      });
    }
    if (result === 'invalid-resources') {
      throw new AppError('La lista incluye procedimientos inexistentes, inactivos o de otro Dashboard.', {
        statusCode: 400,
        code: 'DASHBOARD_TAB_RESOURCES_INVALID',
      });
    }
    return result;
  }
}
