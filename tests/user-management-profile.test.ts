import { describe, expect, it } from 'vitest';
import {
  companyManagementAccessResponseSchema,
} from '../src/Models/Companies/CompanyManagementDto.js';
import {
  userCompanyAccessApiResponseSchema,
} from '../src/Models/Companies/UserCompanyAccessDto.js';
import {
  createManagedUserSchema,
  updateManagedUserSchema,
} from '../src/Models/Users/UserManagementDto.js';

describe('Editor user profile support', () => {
  it('accepts Editor when creating or updating a managed user', () => {
    expect(
      createManagedUserSchema.safeParse({
        nombre: 'EDITORUSER',
        email: 'editoruser@example.com',
        password: 'a-valid-password',
        perfil: 'Editor',
      }).success,
    ).toBe(true);

    expect(
      updateManagedUserSchema.safeParse({ perfil: 'Editor' }).success,
    ).toBe(true);
  });

  it('accepts Editor in the authenticated profile response', () => {
    expect(
      companyManagementAccessResponseSchema.safeParse({
        success: true,
        message: 'Perfil obtenido correctamente.',
        data: { perfil: 'Editor', canManage: false },
        errors: [],
        meta: { requestId: 'req-editor' },
      }).success,
    ).toBe(true);
  });

  it('accepts Editor users in the company access response', () => {
    expect(
      userCompanyAccessApiResponseSchema.safeParse({
        success: true,
        message: 'Usuarios obtenidos correctamente.',
        data: {
          users: [
            {
              guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
              name: 'EDITORUSER',
              email: 'editoruser@example.com',
              perfil: 'Editor',
              companyIds: [1],
            },
          ],
          companies: [{ id: 1, name: 'Empresa', code: 'EMP' }],
        },
        errors: [],
        meta: { requestId: 'req-editor' },
      }).success,
    ).toBe(true);
  });
});
