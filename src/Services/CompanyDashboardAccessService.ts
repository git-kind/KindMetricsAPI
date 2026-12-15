import type { RowDataPacket } from 'mysql2';
import { pool } from '../Config/DatabaseConfig.js';
import { AppError } from '../Errors/AppError.js';
import type { CompanyDashboardSummary } from '../Models/CompanyDashboards/CompanyDashboardDto.js';
import { actorId } from '../Repositories/StoredProcedures/ActorRepository.js';
import { companyDashboardAccessRepository, type CompanyDashboardAccessRepository } from '../Repositories/CompanyDashboardAccessRepository.js';
import { dashboardAssignmentService, type DashboardAssignmentResult } from './DashboardAssignmentService.js';

type CompanyRow = RowDataPacket & {
  id: number | string;
  guid: string;
  code: string;
  status: string;
  db_name: string | null;
};

export class CompanyDashboardAccessService {
  constructor(
    private readonly repository: CompanyDashboardAccessRepository = companyDashboardAccessRepository,
    private readonly assignDashboardResources: (
      company: { id: number; guid: string; code: string },
      dashboardGuid: string,
    ) => Promise<DashboardAssignmentResult> = dashboardAssignmentService.assign.bind(dashboardAssignmentService),
  ) {}

  async list(companyId: number, search?: string): Promise<CompanyDashboardSummary[]> {
    await this.requireActiveCompany(companyId);
    return this.repository.listForCompany(companyId, search);
  }

  async assign(companyId: number, dashboardId: number, userGuid: string): Promise<CompanyDashboardSummary> {
    const company = await this.requireActiveCompany(companyId);
    const dashboard = await this.repository.findDashboardById(dashboardId);
    if (!dashboard) {
      throw new AppError('El Dashboard solicitado no existe o no tiene un identificador válido.', {
        statusCode: 404,
        code: 'DASHBOARD_NOT_FOUND',
      });
    }

    const assignment = await this.assignDashboardResources({ id: Number(company.id), guid: company.guid, code: company.code }, dashboard.guid);
    if (assignment.failures.length > 0) {
      throw new AppError('No se otorgó acceso al Dashboard porque algunos recursos no pudieron aprovisionarse en la empresa.', {
        statusCode: 503,
        code: 'COMPANY_DASHBOARD_RESOURCES_PROVISION_FAILED',
        context: { companyId, dashboardGuid: dashboard.guid, failures: assignment.failures },
      });
    }
    const actor = await actorId(userGuid);
    await this.repository.withTransaction((connection) => this.repository.grant(connection, companyId, dashboardId, actor));

    const dashboards = await this.repository.listForCompany(companyId);
    const assigned = dashboards.find((item) => item.id === dashboardId);
    if (!assigned) {
      throw new AppError('El Dashboard se asignó, pero no se pudo recuperar el resultado.', {
        statusCode: 503,
        code: 'COMPANY_DASHBOARD_ASSIGNMENT_RESULT_UNAVAILABLE',
      });
    }
    return assigned;
  }

  async revoke(companyId: number, dashboardId: number, userGuid: string): Promise<CompanyDashboardSummary> {
    await this.requireActiveCompany(companyId);
    const dashboard = await this.repository.findDashboardById(dashboardId);
    if (!dashboard) {
      throw new AppError('El Dashboard solicitado no existe o no tiene un identificador válido.', {
        statusCode: 404,
        code: 'DASHBOARD_NOT_FOUND',
      });
    }

    const actor = await actorId(userGuid);
    await this.repository.withTransaction((connection) => this.repository.revoke(connection, companyId, dashboardId, actor));
    const dashboards = await this.repository.listForCompany(companyId);
    const revoked = dashboards.find((item) => item.id === dashboardId);
    if (!revoked) {
      throw new AppError('El acceso se revocó, pero no se pudo recuperar el resultado.', {
        statusCode: 503,
        code: 'COMPANY_DASHBOARD_REVOCATION_RESULT_UNAVAILABLE',
      });
    }
    return revoked;
  }

  async hasDashboardAccess(companyId: number, dashboardGuid: string): Promise<boolean> {
    const [rows] = await pool.execute<(RowDataPacket & { dashboard_id: number | string })[]>('SELECT id AS dashboard_id FROM dashboards WHERE guid = ?', [
      dashboardGuid,
    ]);
    if (rows.length !== 1) return false;
    return this.repository.hasDashboardAccess([companyId], dashboardGuid);
  }

  listCompanyIdsForUser(userGuid: string): Promise<number[]> {
    return this.repository.listCompanyIdsForUser(userGuid);
  }

  hasDashboardAccessForCompanies(companyIds: number[], dashboardGuid: string): Promise<boolean> {
    return this.repository.hasDashboardAccess(companyIds, dashboardGuid);
  }

  hasAnyDashboardAccess(companyIds: number[]): Promise<boolean> {
    return this.repository.hasAnyDashboardAccess(companyIds);
  }

  private async requireActiveCompany(companyId: number): Promise<CompanyRow> {
    const [rows] = await pool.execute<CompanyRow[]>(
      `SELECT id, guid, code, status, db_name
       FROM companies
       WHERE id = ?
         AND UPPER(TRIM(status)) = 'ACTIVE'
       LIMIT 1`,
      [companyId],
    );
    const company = rows[0];
    if (!company) {
      throw new AppError('La empresa no existe o está inactiva.', {
        statusCode: 404,
        code: 'COMPANY_NOT_FOUND',
      });
    }
    if (!company.db_name) {
      throw new AppError('La empresa no tiene una base de datos configurada.', {
        statusCode: 409,
        code: 'COMPANY_DATABASE_NOT_CONFIGURED',
      });
    }
    return company;
  }
}

export const companyDashboardAccessService = new CompanyDashboardAccessService();
