import {
  createAndProvisionCompany,
  createCompany,
  deactivateCompany,
  getCompanyById,
  getCompanyByIdForUser,
  getCompanyManagementUserProfile,
  listCompanies,
  listCompaniesForUser,
  provisionCompanyDatabase,
  updateCompany,
} from '../Repositories/CompanyManagementRepository.js';

export class CompanyManagementService {
  getUserProfile(userGuid: string) {
    return getCompanyManagementUserProfile(userGuid);
  }

  list() {
    return listCompanies();
  }

  listForUser(userGuid: string) {
    return listCompaniesForUser(userGuid);
  }

  getById(id: number) {
    return getCompanyById(id);
  }

  getByIdForUser(id: number, userGuid: string) {
    return getCompanyByIdForUser(id, userGuid);
  }

  provisionDatabase(companyId: number, input: Parameters<typeof provisionCompanyDatabase>[1]) {
    return provisionCompanyDatabase(companyId, input);
  }

  create(input: Parameters<typeof createCompany>[0]) {
    return createCompany(input);
  }

  createAndProvision(input: Parameters<typeof createAndProvisionCompany>[0]) {
    return createAndProvisionCompany(input);
  }

  update(id: number, input: Parameters<typeof updateCompany>[1]) {
    return updateCompany(id, input);
  }

  deactivate(id: number) {
    return deactivateCompany(id);
  }
}
