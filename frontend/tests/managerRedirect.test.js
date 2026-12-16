import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getManagerDefaultRoute,
  getPortalBasePath,
  getPortalHomePath,
  getPostLoginRoute,
  hasModuleAccess,
  hasUserPermission,
} from '../src/utils/portalPaths.js'

test('1. Admin redirects to /dashboard and retains full module access', () => {
  const adminUser = {
    id: 1,
    role: 'Admin',
    forcePasswordChange: false,
    permissions: [],
  }
  assert.equal(getPortalHomePath(adminUser), '/dashboard')
  assert.equal(getPostLoginRoute(adminUser), '/dashboard')
  assert.equal(getPortalBasePath(adminUser.role), '/dashboard')
  assert.equal(hasModuleAccess(adminUser, 'dashboard'), true)
  assert.equal(hasUserPermission(adminUser, 'master_data.view'), true)
})

test('2. Manager with dashboard.view (e.g. kumar009) redirects to /manager/dashboard, never /dashboard', () => {
  const kumarManager = {
    id: 14,
    username: 'kumar009',
    role: 'Manager',
    status: 'Active',
    forcePasswordChange: false,
    permissions: ['dashboard.view', 'customers.view', 'loans.view'],
  }
  assert.equal(getPortalHomePath(kumarManager), '/manager/dashboard')
  assert.equal(getPostLoginRoute(kumarManager), '/manager/dashboard')
  assert.equal(getPortalBasePath(kumarManager.role), '/manager')
})

test('3. Manager without dashboard.view redirects to the first authorized Manager module', () => {
  const loansFirst = {
    id: 15,
    role: 'Manager',
    forcePasswordChange: false,
    permissions: ['loans.view', 'collections.view', 'reports.view'],
  }
  assert.equal(getManagerDefaultRoute(loansFirst), '/manager/loans')
  assert.equal(getPortalHomePath(loansFirst), '/manager/loans')
  assert.equal(getPostLoginRoute(loansFirst), '/manager/loans')

  const settingsOnly = {
    id: 16,
    role: 'Manager',
    forcePasswordChange: false,
    permissions: ['settings.view'],
  }
  assert.equal(getPostLoginRoute(settingsOnly), '/manager/settings')
})

test('4. Manager with zero accessible modules or only blocked master_data falls back to /manager/profile, never Admin /dashboard', () => {
  const noModules = {
    id: 17,
    role: 'Manager',
    forcePasswordChange: false,
    permissions: [],
  }
  assert.equal(getManagerDefaultRoute(noModules), '/manager/profile')
  assert.equal(getPortalHomePath(noModules), '/manager/profile')
  assert.equal(getPostLoginRoute(noModules), '/manager/profile')

  const tamperedMasterDataOnly = {
    id: 18,
    role: 'Manager',
    forcePasswordChange: false,
    permissions: ['master_data.view'],
  }
  assert.equal(hasModuleAccess(tamperedMasterDataOnly, 'master_data'), false)
  assert.equal(
    getPostLoginRoute(tamperedMasterDataOnly),
    '/manager/profile',
  )
})

test('5. Mandatory first-login password change routes to /change-password and post-update resolves role destination', () => {
  const tempManager = {
    id: 19,
    role: 'Manager',
    forcePasswordChange: true,
    permissions: ['customers.view', 'loans.view'],
  }
  assert.equal(getPostLoginRoute(tempManager), '/change-password')

  const updatedManager = {
    ...tempManager,
    forcePasswordChange: false,
  }
  assert.equal(getPortalHomePath(updatedManager), '/manager/customers')
  assert.equal(getPostLoginRoute(updatedManager), '/manager/customers')
})

test('6. Collector and Customer login redirects remain unchanged', () => {
  const collector = {
    id: 20,
    role: 'Collector',
    forcePasswordChange: false,
    permissions: ['customers.view'],
  }
  assert.equal(getPostLoginRoute(collector), '/dashboard/my-customers')

  const customer = {
    id: 21,
    role: 'Customer',
    forcePasswordChange: false,
    permissions: [],
  }
  assert.equal(getPostLoginRoute(customer), '/dashboard')
})
