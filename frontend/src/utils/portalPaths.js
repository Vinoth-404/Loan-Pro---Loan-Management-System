import { getDevWorkspaceConfig, getWorkspacePortalOrigin } from './devWorkspace.js'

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

export function getTargetWorkspaceRole(userOrRole) {
  if (!userOrRole) return null
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole.role
  return role === 'Manager' ? 'manager' : 'admin'
}

export function getPortalHomePath(userOrRole) {
  if (!userOrRole) return '/'
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole.role
  if (role === 'Manager') {
    return typeof userOrRole === 'object' && Array.isArray(userOrRole.permissions)
      ? getManagerDefaultRoute(userOrRole)
      : '/manager/dashboard'
  }
  if (role === 'Collector') return '/dashboard/collector-dashboard'
  if (role === 'Customer') return '/dashboard/my-dashboard'
  return '/dashboard'
}

export function getPostLoginRoute(user) {
  if (!user) return '/'
  if (user.forcePasswordChange) return '/change-password'
  return getPortalHomePath(user)
}

export function resolvePortalNavigation(user) {
  if (!user) {
    return {
      path: '/',
      targetWorkspace: null,
      targetOrigin: null,
      requiresCrossOriginHandoff: false,
    }
  }

  const path = getPostLoginRoute(user)
  const targetWorkspace = getTargetWorkspaceRole(user)
  const devWorkspace = getDevWorkspaceConfig()

  let targetOrigin = null
  // Primary single-application mode (Admin workspace on :5173 or single-origin prod)
  // serves Admin, Manager, Collector, and Customer portals on the same origin.
  if (devWorkspace && devWorkspace.role === 'manager' && targetWorkspace !== 'manager') {
    targetOrigin = getWorkspacePortalOrigin(targetWorkspace)
  } else if (!devWorkspace) {
    const configuredOrigin = getWorkspacePortalOrigin(targetWorkspace)
    const currentOrigin =
      typeof window !== 'undefined' ? window.location.origin : ''
    if (
      configuredOrigin &&
      currentOrigin &&
      configuredOrigin.replace(/\/+$/, '') !== currentOrigin.replace(/\/+$/, '')
    ) {
      targetOrigin = configuredOrigin
    }
  }

  return {
    path,
    targetWorkspace,
    targetOrigin,
    requiresCrossOriginHandoff: Boolean(targetOrigin),
  }
}

export function buildPortalHandoffUrl(targetOrigin, handoffCode) {
  const base = String(targetOrigin || '').replace(/\/+$/, '')
  return `${base}/auth/handoff?code=${encodeURIComponent(handoffCode)}`
}

export function isPathAllowedForUser(targetPath, user) {
  const raw = String(targetPath || '').trim()
  if (!raw.startsWith('/') || raw.startsWith('//')) return false
  if (!user) return false
  if (user.role === 'Manager') {
    return raw === '/change-password' || raw.startsWith('/manager')
  }
  if (user.role === 'Collector') {
    return (
      raw === '/dashboard/collector-dashboard' ||
      raw === '/dashboard/my-customers' ||
      raw === '/dashboard/customers' ||
      raw.startsWith('/dashboard/customers/') ||
      raw === '/dashboard/loans' ||
      raw.startsWith('/dashboard/loans/') ||
      raw === '/dashboard/collections' ||
      raw === '/dashboard/field-operations' ||
      raw.startsWith('/dashboard/field-operations?') ||
      raw === '/dashboard/reports' ||
      raw === '/dashboard/reports/collections' ||
      raw === '/dashboard/reports/pending-overdue' ||
      raw === '/dashboard/reports/customers' ||
      raw === '/dashboard/collector-notifications' ||
      raw === '/dashboard/profile'
    )
  }
  if (user.role === 'Customer') {
    return (
      raw === '/dashboard/my-dashboard' ||
      raw === '/dashboard/my-profile' ||
      raw === '/dashboard/loans' ||
      raw.startsWith('/dashboard/loans/') ||
      raw === '/dashboard/emi-schedule' ||
      raw === '/dashboard/payments' ||
      raw === '/dashboard/notifications' ||
      raw === '/dashboard/help'
    )
  }
  return raw.startsWith('/dashboard')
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
