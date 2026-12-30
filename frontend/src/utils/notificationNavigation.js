import { hasUserPermission } from './portalPaths.js'

export function getNotificationsPagePath(user) {
  if (!user) return '/dashboard/notifications'
  if (user.role === 'Manager') return '/manager/notifications'
  if (user.role === 'Collector') return '/dashboard/collector-notifications'
  return '/dashboard/notifications'
}

export function resolveNotificationNavigation(notification, user) {
  if (!notification || !user) {
    return { allowed: false, to: null, reason: 'Unable to open notification.' }
  }

  if (
    notification.companyId &&
    user.companyId &&
    Number(notification.companyId) !== Number(user.companyId)
  ) {
    return {
      allowed: false,
      to: null,
      reason: 'Notification belongs to a different company workspace.',
    }
  }

  const loanId = Number(notification.loanId || 0)
  const customerId = Number(notification.customerId || 0)

  if (user.role === 'Admin') {
    if (loanId > 0) return { allowed: true, to: `/dashboard/loans/${loanId}` }
    if (customerId > 0) return { allowed: true, to: `/dashboard/customers/${customerId}` }
    return { allowed: true, to: '/dashboard/collections' }
  }

  if (user.role === 'Manager') {
    if (loanId > 0 && hasUserPermission(user, 'loans.view')) {
      return { allowed: true, to: `/manager/loans/${loanId}` }
    }
    if (customerId > 0 && hasUserPermission(user, 'customers.view')) {
      return { allowed: true, to: `/manager/customers/${customerId}` }
    }
    if (hasUserPermission(user, 'collections.view')) {
      return { allowed: true, to: '/manager/collections' }
    }
    return {
      allowed: false,
      to: null,
      reason: 'You do not have permission to view loan or customer details.',
    }
  }

  if (user.role === 'Collector') {
    if (loanId > 0 && hasUserPermission(user, 'loans.view')) {
      return { allowed: true, to: `/dashboard/loans/${loanId}` }
    }
    if (hasUserPermission(user, 'collections.view')) {
      return { allowed: true, to: '/dashboard/collections' }
    }
    if (customerId > 0 && hasUserPermission(user, 'customers.view')) {
      return { allowed: true, to: `/dashboard/customers/${customerId}` }
    }
    return {
      allowed: false,
      to: null,
      reason: 'You do not have permission to view assigned loan or collection details.',
    }
  }

  if (user.role === 'Customer') {
    if (notification.notificationType === 'SUPPORT_UPDATE') {
      return { allowed: true, to: '/dashboard/help' }
    }
    if (notification.notificationType === 'PAYMENT_CONFIRMATION') {
      return { allowed: true, to: '/dashboard/payments' }
    }
    if (loanId > 0) return { allowed: true, to: `/dashboard/loans/${loanId}` }
    return { allowed: true, to: '/dashboard/emi-schedule' }
  }

  return { allowed: false, to: null, reason: 'Unsupported role.' }
}
