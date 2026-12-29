import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

import {
  applyDocumentTheme,
  createThemeSynchronizer,
  DEFAULT_THEME,
  normalizeTheme,
  persistTheme,
  readStoredTheme,
  THEME_CHANNEL_NAME,
  THEME_STORAGE_KEY,
} from '../src/utils/themeRuntime.js'

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  }
}

function createMockDocument() {
  const classes = new Set()
  const attrs = new Map()
  return {
    documentElement: {
      classList: {
        toggle: (name, force) => {
          if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      style: { colorScheme: '' },
    },
  }
}

test('1. Default theme is light and stored preferences persist independently of auth keys', () => {
  const storage = createMockStorage()
  assert.equal(DEFAULT_THEME, 'light')
  assert.equal(readStoredTheme(storage), 'light')
  assert.equal(normalizeTheme('unknown'), 'light')

  // Switching to dark stores only non-sensitive preference key
  persistTheme('dark', storage)
  assert.equal(readStoredTheme(storage), 'dark')
  assert.deepEqual(storage.dump(), { [THEME_STORAGE_KEY]: 'dark' })

  // Applying document theme toggles .dark class, data-theme attribute, and colorScheme
  const doc = createMockDocument()
  applyDocumentTheme('dark', doc)
  assert.equal(doc.documentElement.classList.contains('dark'), true)
  assert.equal(doc.documentElement.getAttribute('data-theme'), 'dark')
  assert.equal(doc.documentElement.style.colorScheme, 'dark')

  // Switching accounts / clearing session storage hints does not reset theme
  storage.setItem('lpm_has_session', '1')
  storage.removeItem('lpm_has_session')
  assert.equal(readStoredTheme(storage), 'dark')

  // Switching back to light cleanly resets root attributes
  persistTheme('light', storage)
  applyDocumentTheme('light', doc)
  assert.equal(doc.documentElement.classList.contains('dark'), false)
  assert.equal(doc.documentElement.getAttribute('data-theme'), 'light')
  assert.equal(doc.documentElement.style.colorScheme, 'light')
})

test('2. Cross-tab synchronization updates via BroadcastChannel and storage events without touching auth tokens', () => {
  const listeners = new Map()
  const win = {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener: (type, fn) => {
      listeners.get(type)?.delete(fn)
    },
  }

  let closed = false
  const channelMessages = []
  let channelHandler = null
  const mockChannel = {
    name: THEME_CHANNEL_NAME,
    addEventListener: (type, fn) => {
      if (type === 'message') channelHandler = fn
    },
    removeEventListener: () => {
      channelHandler = null
    },
    postMessage: (msg) => channelMessages.push(msg),
    close: () => {
      closed = true
    },
  }

  const received = []
  const sync = createThemeSynchronizer({
    win,
    channelFactory: () => mockChannel,
    onRemoteTheme: (next) => received.push(next),
  })

  // Broadcast dark theme from current tab
  sync.broadcast('dark')
  assert.deepEqual(channelMessages, [{ theme: 'dark' }])

  // Receive BroadcastChannel message from another tab
  channelHandler?.({ data: { theme: 'dark' } })
  assert.deepEqual(received, ['dark'])

  // Storage event for unrelated auth key is ignored
  for (const fn of listeners.get('storage') || []) {
    fn({ key: 'lpm_has_session_sync', newValue: '0' })
  }
  assert.deepEqual(received, ['dark'])

  // Storage event for THEME_STORAGE_KEY synchronizes
  for (const fn of listeners.get('storage') || []) {
    fn({ key: THEME_STORAGE_KEY, newValue: 'light' })
  }
  assert.deepEqual(received, ['dark', 'light'])

  sync.destroy()
  assert.equal(closed, true)
  assert.equal(listeners.get('storage')?.size || 0, 0)
})

test('3. Global ThemeProvider, pre-paint anti-flash script, all role headers, and dark tokens are wired across portals', async () => {
  const [
    indexHtml,
    indexCss,
    appSrc,
    adminLayoutSrc,
    superAdminLayoutSrc,
    authLayoutSrc,
    toggleBtnSrc,
  ] = await Promise.all([
    fs.readFile(new URL('../index.html', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/index.css', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/components/dashboard/AdminLayout.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/components/superAdmin/SuperAdminLayout.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/components/auth/AuthLayout.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/components/ui/ThemeToggleButton.jsx', import.meta.url), 'utf8'),
  ])

  // Pre-paint synchronous anti-flash script before module entry
  const scriptIdx = indexHtml.indexOf("window.localStorage.getItem('loan_pro_theme')")
  const moduleIdx = indexHtml.indexOf('/src/main.jsx')
  assert.ok(scriptIdx > 0 && scriptIdx < moduleIdx, 'Theme script must execute before main.jsx')

  // Centralized root ThemeProvider above BrowserRouter (covering all 5 roles & auth flows)
  assert.match(appSrc, /import\s+\{\s*ThemeProvider\s*\}\s+from\s+'\.\/context\/ThemeContext'/)
  assert.match(appSrc, /<ThemeProvider>[\s\S]*<BrowserRouter>/)

  // Top-right theme toggle rendered across Admin/Manager/Collector/Customer, Super Admin, and Auth layouts
  assert.match(adminLayoutSrc, /<ThemeToggleButton\s*\/>/)
  assert.match(superAdminLayoutSrc, /<ThemeToggleButton\s*\/>/)
  assert.match(authLayoutSrc, /<ThemeToggleButton\s*\/>/)
  assert.match(toggleBtnSrc, /Sun/)
  assert.match(toggleBtnSrc, /Moon/)
  assert.match(toggleBtnSrc, /aria-pressed=\{isDark\}/)

  // CSS tokens for dark palette & print preservation
  assert.match(indexCss, /@custom-variant dark/)
  assert.match(indexCss, /#111827/)
  assert.match(indexCss, /#0b1220/)
  assert.match(indexCss, /#1f2937/)
  assert.match(indexCss, /#273449/)
  assert.match(indexCss, /#f9fafb/)
  assert.match(indexCss, /@media print/)
})
