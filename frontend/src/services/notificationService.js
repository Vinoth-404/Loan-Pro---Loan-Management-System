import api from './api'
import {
  buildCacheKey,
  cachedQuery,
  invalidateCachePrefixes,
} from '../utils/queryCache'

const notificationListeners = new Set()

export function subscribeNotificationChanges(listener) {
  if (typeof listener !== 'function') return () => {}
  notificationListeners.add(listener)
  return () => {
    notificationListeners.delete(listener)
  }
}

export function emitNotificationChange() {
  invalidateCachePrefixes('tenant', ['notifications'])
  for (const listener of notificationListeners) {
    try {
      listener()
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getNotifications(params = {}, signal, { forceRefresh = false } = {}) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey('notifications:list', params),
    staleTimeMs: 10_000,
    forceRefresh,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/notifications', { params })
      return data
    },
  })
}

export function getUnreadNotificationCount(signal, { forceRefresh = false } = {}) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'notifications:unread-count',
    staleTimeMs: 10_000,
    forceRefresh,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/notifications/unread-count')
      return data
    },
  })
}

export async function markNotificationRead(notificationId) {
  const { data } = await api.patch(`/notifications/${notificationId}/read`)
  emitNotificationChange()
  return data
}

export async function markAllNotificationsRead() {
  const { data } = await api.patch('/notifications/read-all')
  emitNotificationChange()
  return data
}
