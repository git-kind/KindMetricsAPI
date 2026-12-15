import type { FastifyInstance } from 'fastify';
import { authRoutes } from '../Controllers/AuthController.js';
import { entityRoutes } from '../Controllers/EntityController.js';
import { userRoutes } from '../Controllers/UserController.js';
import { userManagementRoutes } from '../Controllers/UserManagementController.js';
import { companyManagementRoutes } from '../Controllers/CompanyManagementController.js';
import { companySelectionRoutes } from '../Controllers/CompanySelectionController.js';
import { userCompanyAccessRoutes } from '../Controllers/UserCompanyAccessController.js';
import { companyResellerRoutes } from '../Controllers/CompanyResellerController.js';
import { queryRoutes } from '../Controllers/QueryController.js';
import { dashboardRoutes } from './DashboardRoutes.js';
import { dashboardTabsRoutes } from './DashboardTabsRoutes.js';
import { dashboardPanelsRoutes } from './DashboardPanelsRoutes.js';
import { dashboardProceduresRoutes } from './DashboardProceduresRoutes.js';
import { dashboardMetadataRoutes } from './DashboardMetadataRoutes.js';
import { dashboardResourcesRoutes } from './DashboardResourcesRoutes.js';
import { dashboardDataScopesRoutes } from './DashboardDataScopesRoutes.js';
import { dashboardAssignmentRoutes } from './DashboardAssignmentRoutes.js';
import { companyDashboardAccessRoutes } from './CompanyDashboardAccessRoutes.js';

const apiPrefix = '/api/v1';

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  // Auth component
  await app.register(authRoutes, { prefix: apiPrefix });

  // Generic entity CRUD component
  await app.register(entityRoutes, { prefix: apiPrefix });

  // Users component
  await app.register(userRoutes, { prefix: apiPrefix });

  // User management component
  await app.register(userManagementRoutes, { prefix: apiPrefix });

  // Company management component
  await app.register(companyManagementRoutes, { prefix: apiPrefix });

  // Authenticated company selection
  await app.register(companySelectionRoutes, { prefix: apiPrefix });

  // User-company access component
  await app.register(userCompanyAccessRoutes, { prefix: apiPrefix });

  // Company resellers component
  await app.register(companyResellerRoutes, { prefix: apiPrefix });

  // Query component
  await app.register(queryRoutes, { prefix: apiPrefix });

  // Dashboard components
  await app.register(dashboardRoutes, { prefix: apiPrefix });
  await app.register(dashboardTabsRoutes, { prefix: apiPrefix });
  await app.register(dashboardPanelsRoutes, { prefix: apiPrefix });
  await app.register(dashboardProceduresRoutes, { prefix: apiPrefix });
  await app.register(dashboardMetadataRoutes, { prefix: apiPrefix });
  await app.register(dashboardResourcesRoutes, { prefix: apiPrefix });
  await app.register(dashboardDataScopesRoutes, { prefix: apiPrefix });
  await app.register(dashboardAssignmentRoutes, { prefix: apiPrefix });
  await app.register(companyDashboardAccessRoutes, { prefix: apiPrefix });
}
