/* global __LOAN_PRO_DEV_ENV__ */

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1'])

export function resolveRuntimeDevWorkspaceFromLocation(
  locationObj = typeof window !== 'undefined' ? window.location : null
) {
  if (!locationObj) return null

  const hostname = String(locationObj.hostname || '').trim().toLowerCase()
  const port = String(locationObj.port || '').trim()

  if (!LOCAL_DEV_HOSTS.has(hostname)) {
    return null
  }

  const portalOrigins = {
    admin: `http://${hostname}:5173`,
    manager: `http://${hostname}:5174`,
  }

  if (port === '5173') {
    return {
      role: 'admin',
      label: 'ADMIN DEVELOPMENT',
      branch: 'runtime-fallback',
      frontendPort: 5173,
      backendPort: 5000,
      backendOrigin: `http://${hostname}:5000`,
      apiBaseUrl: `http://${hostname}:5000/api`,
      portalOrigins,
    }
  }

  if (port === '5174') {
    return {
      role: 'manager',
      label: 'MANAGER DEVELOPMENT',
      branch: 'runtime-fallback',
      frontendPort: 5174,
      backendPort: 5001,
      backendOrigin: `http://${hostname}:5001`,
      apiBaseUrl: `http://${hostname}:5001/api`,
      portalOrigins,
    }
  }

  return null
}

export function getDevWorkspaceConfig(options = {}) {
  if (import.meta.env?.PROD) {
    return null
  }
  const viteEnv =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : null
  if (viteEnv && !viteEnv.DEV) {
    return null
  }

  if (typeof __LOAN_PRO_DEV_ENV__ !== 'undefined' && __LOAN_PRO_DEV_ENV__) {
    return __LOAN_PRO_DEV_ENV__
  }

  const allowRuntimeFallback =
    Boolean(viteEnv?.DEV) || globalThis.__LOAN_PRO_TEST_DEV_MODE__ === true
  if (!allowRuntimeFallback) {
    return null
  }

  const locationObj =
    options.location !== undefined
      ? options.location
      : typeof window !== 'undefined'
        ? window.location
        : null

  return resolveRuntimeDevWorkspaceFromLocation(locationObj)
}

export function getWorkspacePortalOrigin(targetWorkspaceRole, options = {}) {
  if (!targetWorkspaceRole) return null

  const devWorkspace = getDevWorkspaceConfig(options)
  if (devWorkspace?.portalOrigins?.[targetWorkspaceRole]) {
    return devWorkspace.portalOrigins[targetWorkspaceRole]
  }

  const viteEnv =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : null

  if (targetWorkspaceRole === 'manager') {
    const configured = String(viteEnv?.VITE_MANAGER_APP_URL || '').trim()
    return configured || null
  }

  if (targetWorkspaceRole === 'admin') {
    const configured = String(viteEnv?.VITE_ADMIN_APP_URL || '').trim()
    return configured || null
  }

  return null
}

export function getWorkspaceBackendPort(targetWorkspaceRole, options = {}) {
  if (import.meta.env?.PROD) {
    return null
  }
  const viteEnv =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : null
  if (viteEnv && !viteEnv.DEV) {
    return null
  }
  const devWorkspace = getDevWorkspaceConfig(options)
  if (!devWorkspace) return null
  if (targetWorkspaceRole === 'manager') return 5001
  if (targetWorkspaceRole === 'admin') return 5000
  return null
}
