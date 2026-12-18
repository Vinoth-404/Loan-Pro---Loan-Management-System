const { execFileSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '../..');

function readGitBranch(cwd = REPO_ROOT) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

function resolveDevWorkspaceProfile({
  workspaceRoot = REPO_ROOT,
  branch = readGitBranch(workspaceRoot),
  configuredPort,
  configuredCorsOrigin,
} = {}) {
  const folderName = path.basename(workspaceRoot);
  const isManagerWorkspace = /_wt_manager|manager/i.test(folderName);
  const workspaceRole = isManagerWorkspace ? 'manager' : 'admin';

  const profile = isManagerWorkspace
    ? {
        role: 'manager',
        label: 'MANAGER DEVELOPMENT',
        workspacePath: workspaceRoot,
        folderName,
        branch,
        frontendPort: 5174,
        backendPort: 5001,
        allowedDevOrigins: ['http://localhost:5174', 'http://127.0.0.1:5174'],
        blockedDevOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
      }
    : {
        role: 'admin',
        label: 'ADMIN DEVELOPMENT',
        workspacePath: workspaceRoot,
        folderName,
        branch,
        frontendPort: 5173,
        backendPort: 5000,
        allowedDevOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
        blockedDevOrigins: ['http://localhost:5174', 'http://127.0.0.1:5174'],
      };

  const warnings = [];

  if (isManagerWorkspace && !branch.startsWith('feature/manager')) {
    warnings.push(
      `Manager worktree is currently on branch "${branch}" (expected "feature/manager-*").`
    );
  }
  if (!isManagerWorkspace && branch.startsWith('feature/manager')) {
    warnings.push(
      `Admin workspace is currently on Manager branch "${branch}". Use the Manager worktree for Manager development.`
    );
  }

  if (
    configuredPort !== undefined &&
    configuredPort !== null &&
    Number(configuredPort) !== profile.backendPort
  ) {
    warnings.push(
      `.env PORT=${configuredPort} overridden to isolated ${profile.role} backend port ${profile.backendPort}.`
    );
  }

  const corsValue = String(configuredCorsOrigin || '').trim();
  if (
    corsValue &&
    profile.blockedDevOrigins.some((blocked) => corsValue.includes(blocked))
  ) {
    warnings.push(
      `.env CORS_ORIGIN="${corsValue}" references another workspace origin; enforced allowed origins: ${profile.allowedDevOrigins.join(', ')}.`
    );
  }

  return {
    ...profile,
    warnings,
  };
}

function probePortBinding(options) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', (err) => {
      resolve(Boolean(err && err.code === 'EADDRINUSE'));
    });
    tester.once('listening', () => {
      tester.close(() => resolve(false));
    });
    tester.listen(options);
  });
}

async function checkPortInUse(port) {
  const defaultBusy = await probePortBinding(port);
  if (defaultBusy) return true;
  return probePortBinding({ port, host: '127.0.0.1' });
}

function logBackendStartupBanner(profile, nodeEnv) {
  console.log('============================================================');
  console.log(` ${profile.label} (Backend API)`);
  console.log(` Workspace Path : ${profile.workspacePath}`);
  console.log(` Active Branch  : ${profile.branch}`);
  console.log(` Backend Port   : ${profile.backendPort} (${nodeEnv})`);
  console.log(
    ` Frontend Port  : ${profile.frontendPort} (${profile.allowedDevOrigins.join(', ')})`
  );
  if (profile.warnings.length > 0) {
    for (const warning of profile.warnings) {
      console.warn(` [WORKSPACE WARNING] ${warning}`);
    }
  }
  console.log('============================================================');
}

module.exports = {
  resolveDevWorkspaceProfile,
  checkPortInUse,
  logBackendStartupBanner,
};
