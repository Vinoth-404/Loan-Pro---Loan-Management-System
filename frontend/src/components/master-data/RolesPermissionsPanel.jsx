import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  CheckSquare,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Power,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import { extractApiError } from '../../services/api'
import { formatLoanDateTime as formatTimestamp } from '../../utils/loanFormat'
import {
  createCustomRole,
  deleteCustomRole,
  getRolePermissions,
  getRolesOverview,
  restoreDefaultRolePermissions,
  updateCustomRole,
  updateCustomRoleStatus,
  updateRolePermissions,
} from '../../services/masterDataService'
import { AppEmptyState } from '../ui/DataStates'
import { APP_UI } from '../ui/layoutTokens'
import StatusBanner from '../ui/StatusBanner'
import RoleFormModal from './RoleFormModal'

const ACTION_COLUMNS = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'approve', label: 'Approve' },
  { key: 'toggle_status', label: 'Activate / Deactivate' },
  { key: 'export', label: 'Export' },
]

const MODULE_DESCRIPTION_FALLBACKS = {
  dashboard: 'View portfolio overview metrics and daily operational summaries.',
  customers: 'View and manage customer profiles, contact details, and records.',
  loans: 'Create, update, and monitor customer loan accounts and schedules.',
  collections: 'Record repayments, track daily collections, and follow up on dues.',
  accounts: 'Manage cash books, ledger entries, expenses, and financial balances.',
  staff: 'Manage staff accounts, roles, and active team status.',
  reports: 'View and export financial, collection, and portfolio reports.',
  master_data: 'Configure loan types, interest types, payment methods, and categories.',
  settings: 'View and update company profile and system preferences.',
}

const CUSTOMER_OWN_DATA_ITEMS = [
  {
    key: 'customers',
    label: 'My Profile',
    description: 'View own personal details and KYC status only.',
  },
  {
    key: 'loans',
    label: 'My Loans',
    description: 'View own active and closed loan accounts only.',
  },
  {
    key: 'collections',
    label: 'My Repayments',
    description: 'View own repayment schedule and payment history only.',
  },
]

function getRoleCardMeta(role) {
  if (role.roleName === 'Admin') {
    return { badge: 'Full Access', icon: Lock }
  }
  if (role.roleName === 'Customer') {
    return { badge: 'Own Data Only', icon: UserCheck }
  }
  if (!role.isSystem) {
    return {
      badge: role.isActive ? 'Custom' : 'Custom · Inactive',
      icon: SlidersHorizontal,
    }
  }
  return { badge: 'Configurable', icon: SlidersHorizontal }
}

function countEnabledModules(modules, grantedKeys) {
  if (!Array.isArray(modules) || !modules.length) return 0
  const keySet = new Set(grantedKeys)
  return modules.filter((mod) =>
    (mod.actions || []).some((actionKey) =>
      keySet.has(`${mod.moduleKey}.${actionKey}`),
    ),
  ).length
}

function ConfirmActionModal({
  isOpen,
  mode,
  roleMeta,
  moduleChanges,
  isSubmitting,
  errorMessage,
  onCancel,
  onConfirm,
}) {
  const dialogRef = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [isOpen])

  if (!isOpen) return null

  const roleName = roleMeta?.roleName || ''
  const isNextActive = !roleMeta?.isActive

  let title = `Save Changes for ${roleName}?`
  let subtitle =
    'Updated permissions take effect immediately for users with this role.'
  let confirmLabel = 'Confirm Save'

  if (mode === 'restore') {
    title = `Restore Default Permissions — ${roleName}`
    subtitle = 'Resets this role back to its initial default permission set.'
    confirmLabel = 'Confirm Restore'
  } else if (mode === 'status') {
    title = `${isNextActive ? 'Activate' : 'Deactivate'} Custom Role — ${roleName}`
    subtitle = isNextActive
      ? 'Activating makes this role available for assignment and permission enforcement.'
      : 'Deactivating blocks access for this role. Active assigned users must be reassigned first.'
    confirmLabel = isNextActive ? 'Confirm Activate' : 'Confirm Deactivate'
  } else if (mode === 'delete') {
    title = `Delete Custom Role — ${roleName}`
    subtitle = 'Only custom roles with zero assigned users can be removed.'
    confirmLabel = 'Confirm Delete'
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onCancel}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl border border-[#E5E7EB] bg-white p-0 text-[#111111] shadow-xl backdrop:bg-black/40"
    >
      <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
        <div>
          <h2 id={titleId} className="text-base font-semibold text-[#111111]">
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">{subtitle}</p>
        </div>

        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          aria-label="Close confirmation modal"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111] disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-col gap-4 p-6">
        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        {mode === 'restore' ? (
          <p className="text-sm text-[#4B5563]">
            This will reset <strong className="text-[#111111]">{roleName}</strong>{' '}
            to its default permissions and record the change in the audit log.
          </p>
        ) : mode === 'status' ? (
          <p className="text-sm text-[#4B5563]">
            Are you sure you want to{' '}
            <strong className="text-[#111111]">
              {isNextActive ? 'activate' : 'deactivate'}
            </strong>{' '}
            the custom role <strong className="text-[#111111]">{roleName}</strong>
            ?
          </p>
        ) : mode === 'delete' ? (
          <p className="text-sm text-[#4B5563]">
            Are you sure you want to permanently delete{' '}
            <strong className="text-[#111111]">{roleName}</strong>? This action
            will be recorded in the audit log.
          </p>
        ) : (
          <div className="space-y-3 text-sm text-[#4B5563]">
            <p>
              Please confirm the following access updates for{' '}
              <strong className="text-[#111111]">{roleName}</strong>:
            </p>

            {moduleChanges.length > 0 ? (
              <ul className="divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB] bg-[#FAFAFA]">
                {moduleChanges.map((change) => (
                  <li
                    key={change.moduleKey}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-medium text-[#111111]">
                      {change.moduleLabel}
                    </span>
                    <span className="rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 font-medium text-[#111111]">
                      {change.summary}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={isSubmitting}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSubmitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isSubmitting ? 'Applying...' : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}

export default function RolesPermissionsPanel() {
  const [roles, setRoles] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [selectedRole, setSelectedRole] = useState('Manager')
  const [roleMatrix, setRoleMatrix] = useState(null)
  const [draftKeys, setDraftKeys] = useState([])
  const [rememberedKeysByScope, setRememberedKeysByScope] = useState({})
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false)

  const [isLoadingOverview, setIsLoadingOverview] = useState(true)
  const [isLoadingMatrix, setIsLoadingMatrix] = useState(true)
  const [overviewError, setOverviewError] = useState(null)
  const [matrixError, setMatrixError] = useState(null)
  const [actionBanner, setActionBanner] = useState(null)

  const [roleModalState, setRoleModalState] = useState({
    isOpen: false,
    mode: 'create',
    role: null,
    openSeq: 0,
  })

  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    mode: 'save',
    isSubmitting: false,
    error: null,
  })

  useEffect(() => {
    const controller = new AbortController()

    getRolesOverview(controller.signal)
      .then((data) => {
        setRoles(data.roles || [])
        setAuditLogs(data.auditLogs || [])
        setOverviewError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setOverviewError(extractApiError(error, 'Failed to load system roles.'))
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingOverview(false)
        }
      })

    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    getRolePermissions(selectedRole, controller.signal)
      .then((data) => {
        setRoleMatrix(data)
        const granted = (data.permissions || [])
          .filter((perm) => perm.isGranted)
          .map((perm) => perm.permissionKey)
        setDraftKeys(granted)
        setMatrixError(null)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setMatrixError(
          extractApiError(error, 'Failed to load role permissions.'),
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingMatrix(false)
        }
      })

    return () => controller.abort()
  }, [selectedRole])

  const savedKeys = useMemo(() => {
    if (!roleMatrix?.permissions) return []
    return roleMatrix.permissions
      .filter((perm) => perm.isGranted)
      .map((perm) => perm.permissionKey)
  }, [roleMatrix])

  const diffSummary = useMemo(() => {
    const savedSet = new Set(savedKeys)
    const draftSet = new Set(draftKeys)
    const moduleChanges = []

    for (const mod of roleMatrix?.modules || []) {
      const modKeys = (mod.actions || []).map(
        (actionKey) => `${mod.moduleKey}.${actionKey}`,
      )
      const before = modKeys.filter((k) => savedSet.has(k))
      const after = modKeys.filter((k) => draftSet.has(k))

      const changed =
        before.length !== after.length || before.some((k) => !draftSet.has(k))
      if (!changed) continue

      let summary = ''
      if (before.length === 0 && after.length > 0) {
        summary = 'Turned ON'
      } else if (before.length > 0 && after.length === 0) {
        summary = 'Turned OFF'
      } else {
        const labels = after
          .map((k) => {
            const actionKey = k.split('.')[1]
            return ACTION_COLUMNS.find((col) => col.key === actionKey)?.label
          })
          .filter(Boolean)
        summary = `Updated (${labels.join(', ')})`
      }

      moduleChanges.push({
        moduleKey: mod.moduleKey,
        moduleLabel: mod.moduleLabel,
        summary,
      })
    }

    return {
      moduleChanges,
      hasChanges: moduleChanges.length > 0,
    }
  }, [draftKeys, roleMatrix, savedKeys])

  const activeRoleMeta = useMemo(() => {
    const overviewMatch = roles.find((role) => role.roleName === selectedRole)
    if (roleMatrix?.role && roleMatrix.role.roleName === selectedRole) {
      return { ...overviewMatch, ...roleMatrix.role }
    }
    return overviewMatch || null
  }, [roleMatrix, roles, selectedRole])

  const isConfigurable = Boolean(activeRoleMeta?.isConfigurable)
  const isCustomRole = Boolean(activeRoleMeta && !activeRoleMeta.isSystem)

  const enabledModulesCount = useMemo(() => {
    if (!roleMatrix?.modules) return null
    return countEnabledModules(roleMatrix.modules, savedKeys)
  }, [roleMatrix, savedKeys])

  function handleSelectRole(roleName) {
    if (roleName === selectedRole) return
    setActionBanner(null)
    setMatrixError(null)
    setIsLoadingMatrix(true)
    setIsAdvancedOpen(false)
    setSelectedRole(roleName)
  }

  function openCreateRoleModal() {
    setRoleModalState((prev) => ({
      isOpen: true,
      mode: 'create',
      role: null,
      openSeq: prev.openSeq + 1,
    }))
  }

  function openEditRoleModal() {
    if (!isCustomRole || !activeRoleMeta) return
    setRoleModalState((prev) => ({
      isOpen: true,
      mode: 'edit',
      role: activeRoleMeta,
      openSeq: prev.openSeq + 1,
    }))
  }

  function closeRoleModal() {
    setRoleModalState((prev) => ({ ...prev, isOpen: false }))
  }

  async function handleSaveRoleModal(payload) {
    if (roleModalState.mode === 'edit' && roleModalState.role) {
      const response = await updateCustomRole(
        roleModalState.role.roleName,
        payload,
      )
      setRoles(response.roles || [])
      setAuditLogs(response.auditLogs || [])
      setRoleMatrix(response)
      setSelectedRole(response.role.roleName)
      setActionBanner({
        tone: 'info',
        title: 'Custom role updated',
        message: response.message,
      })
      return
    }

    const response = await createCustomRole(payload)
    setRoles(response.roles || [])
    setAuditLogs(response.auditLogs || [])
    setRoleMatrix(response)
    setDraftKeys([])
    setIsLoadingMatrix(false)
    setIsAdvancedOpen(false)
    setSelectedRole(response.role.roleName)
    setActionBanner({
      tone: 'info',
      title: 'Custom role created',
      message: `${response.message} All modules start OFF—enable modules below and click Save Changes when ready.`,
    })
  }

  function isAdminOnlyModuleForRole(moduleKey) {
    return selectedRole === 'Manager' && moduleKey === 'master_data'
  }

  function handleToggleModuleSwitch(mod) {
    if (!isConfigurable || isAdminOnlyModuleForRole(mod.moduleKey)) return
    setActionBanner(null)

    const modKeys = (mod.actions || []).map(
      (actionKey) => `${mod.moduleKey}.${actionKey}`,
    )
    const activeModKeys = modKeys.filter((key) => draftKeys.includes(key))
    const scopeKey = `${selectedRole}:${mod.moduleKey}`

    if (activeModKeys.length > 0) {
      setRememberedKeysByScope((prev) => ({
        ...prev,
        [scopeKey]: activeModKeys,
      }))
      setDraftKeys((prev) => prev.filter((key) => !modKeys.includes(key)))
      return
    }

    const remembered = (rememberedKeysByScope[scopeKey] || []).filter((key) =>
      modKeys.includes(key),
    )
    const keysToEnable =
      remembered.length > 0
        ? remembered
        : mod.actions?.includes('view')
          ? [`${mod.moduleKey}.view`]
          : modKeys.slice(0, 1)

    setDraftKeys((prev) => Array.from(new Set([...prev, ...keysToEnable])))
  }

  function handleTogglePermission(permissionKey) {
    const moduleKey = String(permissionKey || '').split('.')[0]
    if (!isConfigurable || isAdminOnlyModuleForRole(moduleKey)) return
    setActionBanner(null)
    setDraftKeys((prev) =>
      prev.includes(permissionKey)
        ? prev.filter((item) => item !== permissionKey)
        : [...prev, permissionKey],
    )
  }

  function handleToggleModuleRow(moduleItem) {
    if (!isConfigurable || isAdminOnlyModuleForRole(moduleItem.moduleKey)) return
    setActionBanner(null)
    const moduleKeys = (moduleItem.actions || []).map(
      (actionKey) => `${moduleItem.moduleKey}.${actionKey}`,
    )
    const allChecked = moduleKeys.every((key) => draftKeys.includes(key))

    setDraftKeys((prev) => {
      if (allChecked) {
        return prev.filter((key) => !moduleKeys.includes(key))
      }
      return Array.from(new Set([...prev, ...moduleKeys]))
    })
  }

  function handleDiscardChanges() {
    setDraftKeys(savedKeys)
    setActionBanner(null)
  }

  function openConfirmModal(mode) {
    setConfirmModal({
      isOpen: true,
      mode,
      isSubmitting: false,
      error: null,
    })
  }

  function closeConfirmModal() {
    if (confirmModal.isSubmitting) return
    setConfirmModal({
      isOpen: false,
      mode: 'save',
      isSubmitting: false,
      error: null,
    })
  }

  async function handleConfirmSubmit() {
    setConfirmModal((prev) => ({ ...prev, isSubmitting: true, error: null }))

    try {
      if (confirmModal.mode === 'delete') {
        const response = await deleteCustomRole(selectedRole)
        setRoles(response.roles || [])
        if (response.auditLogs) setAuditLogs(response.auditLogs)
        setConfirmModal({
          isOpen: false,
          mode: 'save',
          isSubmitting: false,
          error: null,
        })
        setIsLoadingMatrix(true)
        setIsAdvancedOpen(false)
        setSelectedRole('Manager')
        setActionBanner({
          tone: 'info',
          title: 'Custom role deleted',
          message: response.message,
        })
        return
      }

      if (confirmModal.mode === 'status') {
        const nextActive = !activeRoleMeta?.isActive
        const response = await updateCustomRoleStatus(selectedRole, nextActive)
        if (response.roles) setRoles(response.roles)
        if (response.auditLogs) setAuditLogs(response.auditLogs)
        setRoleMatrix(response)
        setConfirmModal({
          isOpen: false,
          mode: 'save',
          isSubmitting: false,
          error: null,
        })
        setActionBanner({
          tone: 'info',
          title: nextActive ? 'Role activated' : 'Role deactivated',
          message: response.message,
        })
        return
      }

      const response =
        confirmModal.mode === 'restore'
          ? await restoreDefaultRolePermissions(selectedRole)
          : await updateRolePermissions(selectedRole, draftKeys)

      setRoleMatrix(response)
      const nextGranted = (response.permissions || [])
        .filter((perm) => perm.isGranted)
        .map((perm) => perm.permissionKey)
      setDraftKeys(nextGranted)

      if (response.roles) setRoles(response.roles)
      if (response.auditLogs) setAuditLogs(response.auditLogs)

      setConfirmModal({
        isOpen: false,
        mode: 'save',
        isSubmitting: false,
        error: null,
      })

      setActionBanner({
        tone: 'info',
        title:
          confirmModal.mode === 'restore'
            ? 'Default permissions restored'
            : 'Changes saved',
        message: response.message,
      })
    } catch (error) {
      setConfirmModal((prev) => ({
        ...prev,
        isSubmitting: false,
        error: extractApiError(
          error,
          'Unable to apply requested changes. Please try again.',
        ),
      }))
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {overviewError ? (
        <StatusBanner tone="error" message={overviewError} />
      ) : null}

      {/* Section 1: Role Tabs / Cards */}
      <section className={APP_UI.detailSectionCard}>
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] pb-4">
          <h2 className="text-sm font-semibold text-[#111111]">
            Select a Role
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-1 text-xs font-medium text-[#111111]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {roles.length || 4} Roles
            </span>

            <button
              type="button"
              onClick={openCreateRoleModal}
              className={APP_UI.btnPrimary}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add New Role
            </button>
          </div>
        </div>

        {isLoadingOverview ? (
          <div className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((slot) => (
              <div
                key={slot}
                className="h-28 animate-pulse rounded-xl border border-[#E5E7EB] bg-[#FAFAFA]"
              />
            ))}
          </div>
        ) : (
          <div
            role="tablist"
            aria-label="System and custom roles"
            className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            {roles.map((role) => {
              const isSelected = role.roleName === selectedRole
              const meta = getRoleCardMeta(role)
              const BadgeIcon = meta.icon
              const livePermissionsCount =
                isSelected && roleMatrix ? savedKeys.length : role.grantedCount

              return (
                <button
                  key={role.roleName}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleSelectRole(role.roleName)}
                  className={`flex h-full min-h-28 flex-col justify-between rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
                    isSelected
                      ? 'border-[#111111] bg-[#111111] text-white'
                      : 'border-[#E5E7EB] bg-white text-[#111111] hover:border-[#111111] hover:bg-[#FAFAFA]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold">
                      {role.roleName}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        isSelected
                          ? 'bg-white/15 text-white'
                          : 'bg-[#F3F4F6] text-[#111111]'
                      }`}
                    >
                      <BadgeIcon className="h-3 w-3" aria-hidden="true" />
                      {meta.badge}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-current/15 pt-2.5 text-[11px]">
                    <span
                      className={isSelected ? 'text-white/75' : 'text-[#6B7280]'}
                    >
                      {role.isActive ? 'Active' : 'Inactive'}
                      {!role.isSystem && role.assignedUsersCount > 0
                        ? ` · ${role.assignedUsersCount} ${
                            role.assignedUsersCount === 1 ? 'user' : 'users'
                          }`
                        : ''}
                    </span>
                    <span className="font-semibold">
                      {role.roleName === 'Admin'
                        ? 'All modules'
                        : role.roleName === 'Customer'
                          ? 'Own data'
                          : isSelected && enabledModulesCount !== null
                            ? `${enabledModulesCount} / 9 modules`
                            : `${livePermissionsCount} / ${role.totalCount} actions`}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      {/* Section 2: Simple Role Access Panel */}
      <section className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E7EB] px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#111111]">
                {selectedRole} Module Access
              </h2>

              {isCustomRole && activeRoleMeta?.roleCode ? (
                <span className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-0.5 font-mono text-[10px] font-medium text-[#4B5563]">
                  {activeRoleMeta.roleCode}
                </span>
              ) : null}

              {isCustomRole && !activeRoleMeta?.isActive ? (
                <span className="rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-medium text-[#6B7280]">
                  Inactive
                </span>
              ) : null}

              {isConfigurable && diffSummary.hasChanges ? (
                <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-medium text-white">
                  {diffSummary.moduleChanges.length} unsaved{' '}
                  {diffSummary.moduleChanges.length === 1 ? 'change' : 'changes'}
                </span>
              ) : null}
            </div>

            {selectedRole === 'Admin' || selectedRole === 'Customer' ? (
              <p className="mt-1 text-xs text-[#6B7280]">
                {selectedRole === 'Admin'
                  ? 'Admin has full access to every module and security setting. This role is locked.'
                  : 'Customer access is fixed strictly to their own profile, loans, and repayment history.'}
              </p>
            ) : null}
          </div>

          {isConfigurable ? (
            <div className="flex flex-wrap items-center gap-2">
              {isCustomRole ? (
                <>
                  <button
                    type="button"
                    onClick={openEditRoleModal}
                    disabled={isLoadingMatrix}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit Role
                  </button>

                  <button
                    type="button"
                    onClick={() => openConfirmModal('status')}
                    disabled={isLoadingMatrix}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    {activeRoleMeta?.isActive ? 'Deactivate' : 'Activate'}
                  </button>

                  <button
                    type="button"
                    onClick={() => openConfirmModal('delete')}
                    disabled={
                      isLoadingMatrix ||
                      (activeRoleMeta?.assignedUsersCount || 0) > 0
                    }
                    title={
                      (activeRoleMeta?.assignedUsersCount || 0) > 0
                        ? 'Reassign assigned users before deleting this role'
                        : 'Delete unused custom role'
                    }
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </>
              ) : null}

              {diffSummary.hasChanges ? (
                <button
                  type="button"
                  onClick={handleDiscardChanges}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111]"
                >
                  Discard
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => openConfirmModal('save')}
                disabled={isLoadingMatrix || !diffSummary.hasChanges}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save Changes
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1 text-xs font-medium text-[#111111]">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Locked Role
            </span>
          )}
        </div>

        {actionBanner ? (
          <div className="border-b border-[#E5E7EB] px-5 py-3">
            <StatusBanner
              tone={actionBanner.tone}
              title={actionBanner.title}
              message={actionBanner.message}
            />
          </div>
        ) : null}

        {isCustomRole && !activeRoleMeta?.isActive ? (
          <div className="border-b border-[#E5E7EB] bg-[#FAFAFA] px-5 py-2.5 text-xs text-[#4B5563]">
            This custom role is currently <strong>Inactive</strong>. Users
            cannot be assigned to it and module permissions remain blocked until
            activated.
          </div>
        ) : null}

        {matrixError ? (
          <div className="p-5">
            <StatusBanner tone="error" message={matrixError} />
          </div>
        ) : null}

        {isLoadingMatrix ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm text-[#6B7280]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading {selectedRole} settings...
          </div>
        ) : selectedRole === 'Admin' && roleMatrix?.modules ? (
          <div className="divide-y divide-[#E5E7EB]">
            {roleMatrix.modules.map((mod) => (
              <div
                key={mod.moduleKey}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[#111111]">
                    {mod.moduleLabel}
                  </p>
                  <p className="mt-0.5 text-xs text-[#6B7280]">
                    {mod.moduleDescription ||
                      MODULE_DESCRIPTION_FALLBACKS[mod.moduleKey] ||
                      ''}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#111111] bg-[#111111] px-3 py-1 text-[11px] font-medium text-white">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Always ON
                </span>
              </div>
            ))}
          </div>
        ) : selectedRole === 'Customer' ? (
          <div className="divide-y divide-[#E5E7EB]">
            {CUSTOMER_OWN_DATA_ITEMS.map((item) => (
              <div
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[#111111]">
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-xs text-[#6B7280]">
                    {item.description}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] px-3 py-1 text-[11px] font-medium text-[#111111]">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Own Data Only
                </span>
              </div>
            ))}
            <div className="bg-[#FAFAFA] px-5 py-3.5 text-xs text-[#6B7280]">
              All administrative and staff modules (Dashboard, Accounts, Staff
              Management, Reports, Master Data, Settings) remain blocked for
              Customer accounts.
            </div>
          </div>
        ) : roleMatrix?.modules ? (
          <div>
            {/* Simple Module ON/OFF Toggle List */}
            <div className="divide-y divide-[#E5E7EB]">
              {roleMatrix.modules.map((mod) => {
                const modKeys = (mod.actions || []).map(
                  (actionKey) => `${mod.moduleKey}.${actionKey}`,
                )
                const isAdminOnlyModule = isAdminOnlyModuleForRole(mod.moduleKey)
                const enabledActionCount = isAdminOnlyModule
                  ? 0
                  : modKeys.filter((key) => draftKeys.includes(key)).length
                const isEnabled = !isAdminOnlyModule && enabledActionCount > 0
                const isPartial =
                  !isAdminOnlyModule &&
                  isEnabled &&
                  enabledActionCount < modKeys.length

                return (
                  <div
                    key={mod.moduleKey}
                    className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-[#FAFAFA]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[#111111]">
                          {mod.moduleLabel}
                        </span>
                        {isAdminOnlyModule ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2 py-0.5 text-[10px] font-medium text-[#4B5563]">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            Admin Only
                          </span>
                        ) : null}
                        {isPartial ? (
                          <span className="rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2 py-0.5 text-[10px] font-medium text-[#4B5563]">
                            {enabledActionCount} of {modKeys.length} actions
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-[#6B7280]">
                        {mod.moduleDescription ||
                          MODULE_DESCRIPTION_FALLBACKS[mod.moduleKey] ||
                          ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <span
                        className={`w-8 text-right text-xs font-semibold ${
                          isEnabled ? 'text-[#111111]' : 'text-[#6B7280]'
                        }`}
                      >
                        {isEnabled ? 'ON' : 'OFF'}
                      </span>
                      {isAdminOnlyModule ? (
                        <span
                          aria-label={`${mod.moduleLabel} is restricted to Admin only`}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[11px] font-medium text-[#6B7280]"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          Restricted
                        </span>
                      ) : (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          aria-label={`Toggle ${mod.moduleLabel} access`}
                          onClick={() => handleToggleModuleSwitch(mod)}
                          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] ${
                            isEnabled
                              ? 'border-[#111111] bg-[#111111]'
                              : 'border-[#D1D5DB] bg-[#E5E7EB]'
                          }`}
                        >
                          <span
                            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                              isEnabled ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Optional Collapsed Advanced Permissions Section */}
            <div className="border-t border-[#E5E7EB] bg-[#FAFAFA]">
              <button
                type="button"
                aria-expanded={isAdvancedOpen}
                onClick={() => setIsAdvancedOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#111111]"
              >
                <span className="text-xs font-semibold text-[#111111]">
                  Advanced Permissions
                </span>

                {isAdvancedOpen ? (
                  <ChevronUp
                    className="h-4 w-4 shrink-0 text-[#4B5563]"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-[#4B5563]"
                    aria-hidden="true"
                  />
                )}
              </button>

              {isAdvancedOpen ? (
                <div className="border-t border-[#E5E7EB] bg-white">
                  <div className="flex items-center justify-end border-b border-[#E5E7EB] px-5 py-3">
                    <button
                      type="button"
                      onClick={() => openConfirmModal('restore')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#F9FAFB]"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      Restore Defaults
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className={APP_UI.table}>
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Module</th>
                          {ACTION_COLUMNS.map((col) => (
                            <th key={col.key} className={APP_UI.tableHeadCellCenter}>
                              {col.label}
                            </th>
                          ))}
                          <th className={APP_UI.tableHeadCellRight}>Row</th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-[#E5E7EB] text-sm">
                        {roleMatrix.modules.map((mod) => {
                          const availableActions = new Set(mod.actions || [])
                          const rowKeys = (mod.actions || []).map(
                            (actionKey) => `${mod.moduleKey}.${actionKey}`,
                          )
                          const isAdminOnlyModule = isAdminOnlyModuleForRole(
                            mod.moduleKey,
                          )
                          const allRowChecked =
                            !isAdminOnlyModule &&
                            rowKeys.length > 0 &&
                            rowKeys.every((key) => draftKeys.includes(key))

                          return (
                            <tr
                              key={mod.moduleKey}
                              className={APP_UI.tableBodyRow}
                            >
                              <td className={APP_UI.tableCellStrong}>
                                <div className="flex items-center gap-2">
                                  <span>{mod.moduleLabel}</span>
                                  {isAdminOnlyModule ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2 py-0.5 text-[10px] font-medium text-[#4B5563]">
                                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                      Admin Only
                                    </span>
                                  ) : null}
                                </div>
                              </td>

                              {ACTION_COLUMNS.map((col) => {
                                if (!availableActions.has(col.key)) {
                                  return (
                                    <td
                                      key={col.key}
                                      className="px-4 py-3 text-center text-xs text-[#9CA3AF]"
                                    >
                                      —
                                    </td>
                                  )
                                }

                                const permissionKey = `${mod.moduleKey}.${col.key}`
                                const checked =
                                  !isAdminOnlyModule &&
                                  draftKeys.includes(permissionKey)

                                return (
                                  <td
                                    key={col.key}
                                    className="px-4 py-3 text-center"
                                  >
                                    <input
                                      id={`perm-${selectedRole}-${permissionKey}`}
                                      type="checkbox"
                                      checked={checked}
                                      disabled={isAdminOnlyModule}
                                      onChange={() =>
                                        handleTogglePermission(permissionKey)
                                      }
                                      aria-label={`${mod.moduleLabel} ${col.label}`}
                                      className="h-4 w-4 cursor-pointer rounded border-[#D1D5DB] accent-[#111111] disabled:cursor-not-allowed disabled:opacity-40"
                                    />
                                  </td>
                                )
                              })}

                              <td className={APP_UI.tableCellActions}>
                                {isAdminOnlyModule ? (
                                  <span className="text-[11px] font-medium text-[#6B7280]">
                                    Admin Only
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleModuleRow(mod)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 text-[11px] font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#F3F4F6]"
                                  >
                                    <CheckSquare
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                    {allRowChecked ? 'Clear' : 'All'}
                                  </button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {/* Section 3: Permission Change Audit Log */}
      <section className={APP_UI.sectionCard}>
        <div className={APP_UI.sectionCardHeader}>
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#111111]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#111111]">
              Recent Permission Changes
            </h2>
          </div>
          <span className="text-xs text-[#6B7280]">
            {auditLogs.length}{' '}
            {auditLogs.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className={APP_UI.table}>
            <thead>
              <tr className={APP_UI.tableHeadRow}>
                <th className={APP_UI.tableHeadCell}>Timestamp</th>
                <th className={APP_UI.tableHeadCell}>Role</th>
                <th className={APP_UI.tableHeadCell}>Updated By</th>
                <th className={APP_UI.tableHeadCell}>Summary</th>
              </tr>
            </thead>
            <tbody className={APP_UI.tableBody}>
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-0">
                    <AppEmptyState
                      icon={History}
                      message="No permission changes recorded yet."
                    />
                  </td>
                </tr>
              ) : (
                auditLogs.map((entry) => (
                  <tr key={entry.id} className={APP_UI.tableBodyRow}>
                    <td className={APP_UI.tableCell}>
                      {formatTimestamp(entry.createdAt)}
                    </td>
                    <td className={APP_UI.tableCellStrong}>
                      {entry.targetRole}
                    </td>
                    <td className={APP_UI.tableCell}>
                      {entry.actorName || entry.actorUsername || 'Admin'}
                    </td>
                    <td className="break-words px-4 py-3 text-[#111111]">
                      {entry.summary}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <RoleFormModal
        key={`${roleModalState.mode}-${roleModalState.role?.roleName || 'new'}-${roleModalState.openSeq}`}
        isOpen={roleModalState.isOpen}
        mode={roleModalState.mode}
        initialRole={roleModalState.role}
        onClose={closeRoleModal}
        onSave={handleSaveRoleModal}
      />

      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        mode={confirmModal.mode}
        roleMeta={activeRoleMeta}
        moduleChanges={diffSummary.moduleChanges}
        isSubmitting={confirmModal.isSubmitting}
        errorMessage={confirmModal.error}
        onCancel={closeConfirmModal}
        onConfirm={handleConfirmSubmit}
      />
    </div>
  )
}
