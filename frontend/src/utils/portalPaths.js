export const MANAGER_MODULE_ENTRIES = [
  { key: 'dashboard', path: '/manager/dashboard' },
  { key: 'customers', path: '/manager/customers' },
  { key: 'loans', path: '/manager/loans' },
  { key: 'collections', path: '/manager/collections' },
  { key: 'accounts', path: '/manager/accounts/transactions' },
  { key: 'staff', path: '/manager/staff' },
  { key: 'reports', path: '/manager/reports' },
  { key: 'settings', path: '/manager/settings' },
]

export function getPortalBasePath(role) {
  return role === 'Manager' ? '/manager' : '/dashboard'
}

export function hasUserPermission(user, permissionKey) {
  if (!user || !permissionKey) return false
  if (user.role === 'Admin') return true
  if (
    user.role === 'Manager' &&
    String(permissionKey).startsWith('master_data.')
  ) {
    return false
  }
  if (!Array.isArray(user.permissions)) return false
  return user.permissions.includes(permissionKey)
}

export function hasModuleAccess(user, moduleKey) {
  if (!user || !moduleKey) return false
  if (user.role === 'Admin') return true
  if (user.role === 'Manager' && moduleKey === 'master_data') return false
  if (!Array.isArray(user.permissions)) return false
  return user.permissions.includes(`${moduleKey}.view`)
}

export function getManagerDefaultRoute(user) {
  for (const entry of MANAGER_MODULE_ENTRIES) {
    if (hasModuleAccess(user, entry.key)) {
      return entry.path
    }
  }
  return '/manager/profile'
}

export function getPortalHomePath(userOrRole) {
  if (!userOrRole) return '/'
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole.role
  if (role === 'Manager') {
    return typeof userOrRole === 'object' && Array.isArray(userOrRole.permissions)
      ? getManagerDefaultRoute(userOrRole)
      : '/manager/dashboard'
  }
  if (role === 'Collector') return '/dashboard/my-customers'
  return '/dashboard'
}

export function getPostLoginRoute(user) {
  if (!user) return '/'
  if (user.forcePasswordChange) return '/change-password'
  return getPortalHomePath(user)
}

export function rewritePortalPath(path, role) {
  const raw = String(path || '').trim()
  if (!raw) return getPortalHomePath(role)
  if (role !== 'Manager') return raw
  if (raw === '/dashboard') return '/manager/dashboard'
  if (raw.startsWith('/dashboard/')) {
    return `/manager/${raw.slice('/dashboard/'.length)}`
  }
  return raw
}
