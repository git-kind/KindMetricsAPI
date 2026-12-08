import { AppError } from '../Errors/AppError.js';
import { listUserCompanyResellerAccess, replaceUserCompanyResellerAccess } from '../Repositories/UserCompanyResellerAccessRepository.js';

export class UserCompanyResellerAccessService {
  private handleMissingMigration(error: unknown): never {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_NO_SUCH_TABLE') {
      throw new AppError('El acceso a resellers requiere aplicar DataBaseScripts/0029-user-company-reseller-access.sql en la base central.', {
        statusCode: 503,
        code: 'USER_COMPANY_RESELLER_ACCESS_MIGRATION_REQUIRED',
        cause: error,
      });
    }
    throw error;
  }

  async list(userGuid: string, companyId: number) {
    try {
      return await listUserCompanyResellerAccess(userGuid, companyId);
    } catch (error) {
      return this.handleMissingMigration(error);
    }
  }

  async replace(userGuid: string, companyId: number, resellerIds: number[]) {
    try {
      return await replaceUserCompanyResellerAccess(userGuid, companyId, resellerIds);
    } catch (error) {
      return this.handleMissingMigration(error);
    }
  }
}
