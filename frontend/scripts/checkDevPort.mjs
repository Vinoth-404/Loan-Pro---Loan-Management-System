import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { FRONTEND_DIR, resolveFrontendDevWorkspace } from '../devWorkspace.config.mjs'

function readEnvApiUrl() {
  try {
    const envFile = path.join(FRONTEND_DIR, '.env')
    if (!fs.existsSync(envFile)) return ''
    const content = fs.readFileSync(envFile, 'utf8')
    const match = content.match(/^VITE_API_BASE_URL=(.+)$/m)
    return match ? match[1].trim() : ''
  } catch {
    return ''
  }
}

function probePortBinding(options) {
  return new Promise((resolve) => {
    const tester = net.createServer()
    tester.once('error', (err) => {
      resolve(Boolean(err && err.code === 'EADDRINUSE'))
    })
    tester.once('listening', () => {
      tester.close(() => resolve(false))
    })
    tester.listen(options)
  })
}

async function isPortListening(port) {
  const defaultBusy = await probePortBinding(port)
  if (defaultBusy) return true
  return probePortBinding({ port, host: '127.0.0.1' })
}

async function checkBackendAvailability(profile) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  try {
    const res = await fetch(`${profile.apiBaseUrl}/health`, {
      signal: controller.signal,
    })
    const body = await res.json().catch(() => ({}))
    return { reachable: true, status: res.status, body }
  } catch (error) {
    return { reachable: false, error }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const envApiUrl = process.env.VITE_API_BASE_URL || readEnvApiUrl()
  const profile = resolveFrontendDevWorkspace({ envApiBaseUrl: envApiUrl })

  console.log('============================================================')
  console.log(` ${profile.label} (Frontend Dev Server)`)
  console.log(` Workspace Path : ${profile.workspacePath}`)
  console.log(` Active Branch  : ${profile.branch}`)
  console.log(` Frontend Port  : ${profile.frontendPort}`)
  console.log(` Target Backend : ${profile.backendOrigin} (Port ${profile.backendPort})`)

  for (const warning of profile.warnings) {
    console.warn(` [WORKSPACE WARNING] ${warning}`)
  }

  const portBusy = await isPortListening(profile.frontendPort)
  if (portBusy) {
    console.error(
      ` [PORT CONFLICT] Frontend port ${profile.frontendPort} for ${profile.label} is already in use.`,
    )
    console.error(
      ` Stop the conflicting process on port ${profile.frontendPort} before starting ${profile.folderName}.`,
    )
    console.log('============================================================')
    process.exit(1)
  }

  const backendHealth = await checkBackendAvailability(profile)
  if (!backendHealth.reachable) {
    console.warn(
      ` [BACKEND UNAVAILABLE] Expected ${profile.role} backend at ${profile.apiBaseUrl} is not running yet.`,
    )
    if (profile.role === 'manager') {
      console.warn(
        ` Manager frontend will NOT fall back to Admin backend (:5000). Start backend from ${profile.workspacePath}\\backend.`,
      )
    }
  } else if (
    backendHealth.body?.workspace?.role &&
    backendHealth.body.workspace.role !== profile.role
  ) {
    console.error(
      ` [WORKSPACE MISMATCH] Port ${profile.backendPort} responded as "${backendHealth.body.workspace.label}", expected "${profile.label}".`,
    )
    console.log('============================================================')
    process.exit(1)
  } else {
    console.log(
      ` Backend Check  : Connected to ${profile.label} backend on port ${profile.backendPort}.`,
    )
  }

  console.log('============================================================')
}

main()
