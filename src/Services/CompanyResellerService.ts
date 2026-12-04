import { AppError } from '../Errors/AppError.js';
import type { CreateCompanyResellerInput, UpdateCompanyResellerInput } from '../Models/Companies/CompanyResellerDto.js';
import { CompanyResellerRepository } from '../Repositories/CompanyResellerRepository.js';

export class CompanyResellerService {
  constructor(private readonly repository = new CompanyResellerRepository()) {}

  private handleMissingMigration(error: unknown): never {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_NO_SUCH_TABLE') {
      throw new AppError('El módulo Reseller requiere aplicar DataBaseScripts/0025-data-scopes.sql en la base central.', {
        statusCode: 503,
        code: 'COMPANY_RESELLER_MIGRATION_REQUIRED',
      });
    }
    throw error;
  }

  async list(companyId: number) {
    try {
      const resellers = await this.repository.list(companyId);
      if (!resellers) {
        throw new AppError('La empresa no existe.', {
          statusCode: 404,
          code: 'COMPANY_NOT_FOUND',
        });
      }
      return resellers;
    } catch (error) {
      return this.handleMissingMigration(error);
    }
  }

  async create(companyId: number, input: CreateCompanyResellerInput) {
    try {
      const reseller = await this.repository.create(companyId, input);
      if (!reseller) {
        throw new AppError('La empresa no existe.', {
          statusCode: 404,
          code: 'COMPANY_NOT_FOUND',
        });
      }
      return reseller;
    } catch (error) {
      return this.handleMissingMigration(error);
    }
  }

  async update(companyId: number, resellerGuid: string, input: UpdateCompanyResellerInput) {
    try {
      const reseller = await this.repository.update(companyId, resellerGuid, input);
      if (!reseller) {
        throw new AppError('El reseller no existe en esta empresa.', {
          statusCode: 404,
          code: 'COMPANY_RESELLER_NOT_FOUND',
        });
      }
      return reseller;
    } catch (error) {
      return this.handleMissingMigration(error);
    }
  }

  async delete(companyId: number, resellerGuid: string) {
    try {
      if (!(await this.repository.delete(companyId, resellerGuid))) {
        throw new AppError('El reseller no existe en esta empresa.', {
          statusCode: 404,
          code: 'COMPANY_RESELLER_NOT_FOUND',
        });
      }
    } catch (error) {
      return this.handleMissingMigration(error);
    }
  }
}
