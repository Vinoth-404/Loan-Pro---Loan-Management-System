import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const FRONTEND_DIR = __dirname
export const WORKSPACE_ROOT = path.resolve(__dirname, '..')

export function readGitBranch(cwd = WORKSPACE_ROOT) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return 'unknown'
  }
}

export function resolveFrontendDevWorkspace({
  workspaceRoot = WORKSPACE_ROOT,
  branch = readGitBranch(workspaceRoot),
  envApiBaseUrl = process.env.VITE_API_BASE_URL || '',
} = {}) {
  const folderName = path.basename(workspaceRoot)
  const isManagerWorkspace = /_wt_manager|manager/i.test(folderName)

  const profile = isManagerWorkspace
    ? {
        role: 'manager',
        label: 'MANAGER DEVELOPMENT',
        workspacePath: workspaceRoot,
        folderName,
        branch,
        frontendPort: 5174,
        backendPort: 5001,
        backendOrigin: 'http://localhost:5001',
        apiBaseUrl: 'http://localhost:5001/api',
        portalOrigins: {
          admin: 'http://localhost:5173',
          manager: 'http://localhost:5174',
        },
      }
    : {
        role: 'admin',
        label: 'ADMIN DEVELOPMENT',
        workspacePath: workspaceRoot,
        folderName,
        branch,
        frontendPort: 5173,
        backendPort: 5000,
        backendOrigin: 'http://localhost:5000',
        apiBaseUrl: 'http://localhost:5000/api',
        portalOrigins: {
          admin: 'http://localhost:5173',
          manager: 'http://localhost:5174',
        },
      }

  const warnings = []
  if (isManagerWorkspace && !branch.startsWith('feature/manager')) {
    warnings.push(
      `Manager worktree is on branch "${branch}" (expected "feature/manager-*").`,
    )
  }
  if (!isManagerWorkspace && branch.startsWith('feature/manager')) {
    warnings.push(
      `Admin workspace is on Manager branch "${branch}". Use the Manager worktree for Manager work.`,
    )
  }

  const trimmedEnvUrl = String(envApiBaseUrl || '').trim()
  if (trimmedEnvUrl && !trimmedEnvUrl.includes(`:${profile.backendPort}`)) {
    warnings.push(
      `Ignoring mismatched VITE_API_BASE_URL="${trimmedEnvUrl}"; isolated ${profile.role} frontend uses ${profile.apiBaseUrl}.`,
    )
  }

  return {
    ...profile,
    warnings,
  }
}
