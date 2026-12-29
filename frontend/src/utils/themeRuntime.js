export const THEME_STORAGE_KEY = 'loan_pro_theme'
export const THEME_CHANNEL_NAME = 'lpm_theme_sync_channel'
export const DEFAULT_THEME = 'light'

export function normalizeTheme(value) {
  return value === 'dark' ? 'dark' : 'light'
}

export function readStoredTheme(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage) return DEFAULT_THEME
  try {
    return normalizeTheme(storage.getItem(THEME_STORAGE_KEY))
  } catch {
    return DEFAULT_THEME
  }
}

export function persistTheme(
  theme,
  storage = typeof window !== 'undefined' ? window.localStorage : null
) {
  const normalized = normalizeTheme(theme)
  if (!storage) return normalized
  try {
    storage.setItem(THEME_STORAGE_KEY, normalized)
  } catch {
    // Ignore storage quota or private browsing errors without disrupting UI
  }
  return normalized
}

export function applyDocumentTheme(
  theme,
  doc = typeof document !== 'undefined' ? document : null
) {
  const normalized = normalizeTheme(theme)
  if (!doc || !doc.documentElement) return normalized
  const root = doc.documentElement
  root.classList.toggle('dark', normalized === 'dark')
  root.setAttribute('data-theme', normalized)
  if (root.style) {
    root.style.colorScheme = normalized
  }
  return normalized
}

export function createThemeSynchronizer({
  win = typeof window !== 'undefined' ? window : null,
  channelFactory = typeof BroadcastChannel !== 'undefined'
    ? (name) => new BroadcastChannel(name)
    : null,
  onRemoteTheme,
} = {}) {
  let channel = null
  if (channelFactory) {
    try {
      channel = channelFactory(THEME_CHANNEL_NAME)
    } catch {
      channel = null
    }
  }

  const handleChannelMessage = (event) => {
    const next = event?.data?.theme
    if (next === 'light' || next === 'dark') {
      onRemoteTheme?.(next)
    }
  }

  const handleStorage = (event) => {
    if (!event || event.key !== THEME_STORAGE_KEY) return
    onRemoteTheme?.(normalizeTheme(event.newValue))
  }

  if (channel && typeof channel.addEventListener === 'function') {
    channel.addEventListener('message', handleChannelMessage)
  } else if (channel) {
    channel.onmessage = handleChannelMessage
  }

  win?.addEventListener?.('storage', handleStorage)

  return {
    broadcast(theme) {
      const normalized = normalizeTheme(theme)
      if (!channel || typeof channel.postMessage !== 'function') return
      try {
        channel.postMessage({ theme: normalized })
      } catch {
        // Ignore disconnected channel errors
      }
    },
    destroy() {
      if (channel) {
        try {
          if (typeof channel.removeEventListener === 'function') {
            channel.removeEventListener('message', handleChannelMessage)
          }
          channel.close?.()
        } catch {
          // Ignore close errors
        }
      }
      win?.removeEventListener?.('storage', handleStorage)
    },
  }
}
