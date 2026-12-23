import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Building2,
  DatabaseBackup,
  Download,
  Loader2,
  Lock,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import AccountDeletionDangerZone from '../components/settings/AccountDeletionDangerZone'
import CompanyClosureSection from '../components/settings/CompanyClosureSection'
import { AppErrorState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import ModalShell from '../components/ui/ModalShell'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { useSettings } from '../hooks/useSettings'
import { extractApiError, setAccessToken } from '../services/api'
import {
  changeOwnPassword,
  downloadDatabaseBackup,
  getAdminSettings,
  restoreDatabaseBackup,
  updateBusinessSettings,
  updateCompanyProfile,
} from '../services/settingsService'
import { formatLoanDateTime } from '../utils/loanFormat'

const SETTINGS_TABS = [
  { key: 'company', label: 'Company Profile', icon: Building2 },
  { key: 'business', label: 'Business Settings', icon: SlidersHorizontal },
  { key: 'security', label: 'Security', icon: Lock },
  { key: 'backup', label: 'Backup & Restore', icon: DatabaseBackup },
  { key: 'closure', label: 'Close Company Account', icon: ShieldAlert },
]

const FALLBACK_CURRENCY_OPTIONS = [
  { code: 'INR', label: '₹ INR (Indian Rupee)' },
  { code: 'USD', label: '$ USD (US Dollar)' },
  { code: 'EUR', label: '€ EUR (Euro)' },
  { code: 'GBP', label: '£ GBP (British Pound)' },
  { code: 'AED', label: 'AED (UAE Dirham)' },
  { code: 'SGD', label: 'S$ SGD (Singapore Dollar)' },
]

const FALLBACK_DATE_FORMAT_OPTIONS = [
  { value: 'DD MMM YYYY', label: 'DD MMM YYYY (04 Dec 2026)' },
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY (04/12/2026)' },
  { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY (12/04/2026)' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD (2026-12-04)' },
]

const FALLBACK_FINANCIAL_YEAR_OPTIONS = [
  { value: 'April - March', label: 'April - March (Apr 1 – Mar 31)' },
  { value: 'January - December', label: 'January - December (Jan 1 – Dec 31)' },
  { value: 'July - June', label: 'July - June (Jul 1 – Jun 30)' },
  { value: 'October - September', label: 'October - September (Oct 1 – Sep 30)' },
]

function normalizeMobileClient(value) {
  const stripped = String(value || '').replace(/[\s()-]/g, '')
  let normalized = stripped
  if (stripped.startsWith('+91')) normalized = stripped.slice(3)
  else if (stripped.startsWith('91') && stripped.length === 12)
    normalized = stripped.slice(2)
  else if (stripped.startsWith('0') && stripped.length === 11)
    normalized = stripped.slice(1)
  return /^[6-9]\d{9}$/.test(normalized) ? normalized : null
}

function validateStrongPasswordClient(password) {
  const raw = String(password || '')
  if (raw.length < 8) return 'Password must be at least 8 characters.'
  if (!/[A-Z]/.test(raw))
    return 'Password must include at least one uppercase letter.'
  if (!/[a-z]/.test(raw))
    return 'Password must include at least one lowercase letter.'
  if (!/\d/.test(raw)) return 'Password must include at least one number.'
  if (!/[^A-Za-z0-9]/.test(raw))
    return 'Password must include at least one special character.'
  return ''
}

export default function SettingsPage() {
  const { user, setAuthenticatedUser } = useAuth()
  const isAdmin = user?.role === 'Admin'
  const visibleTabs = isAdmin
    ? SETTINGS_TABS
    : SETTINGS_TABS.filter(
        (tab) => tab.key !== 'backup' && tab.key !== 'closure'
      )
  const [canEditSettings, setCanEditSettings] = useState(isAdmin)
  const canEdit = isAdmin || canEditSettings
  const { applyPreferences, refreshPreferences } = useSettings()
  const [activeTab, setActiveTab] = useState('company')
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const [banner, setBanner] = useState({ type: '', message: '' })

  // Options from backend
  const [options, setOptions] = useState({
    currencies: FALLBACK_CURRENCY_OPTIONS,
    dateFormats: FALLBACK_DATE_FORMAT_OPTIONS,
    financialYears: FALLBACK_FINANCIAL_YEAR_OPTIONS,
  })

  // 1. Company Profile state
  const [companyForm, setCompanyForm] = useState({
    companyName: '',
    mobileNumber: '',
    email: '',
    address: '',
  })
  const [companyErrors, setCompanyErrors] = useState({})
  const [isSavingCompany, setIsSavingCompany] = useState(false)

  // 2. Business Settings state
  const [businessForm, setBusinessForm] = useState({
    currency: 'INR',
    dateFormat: 'DD MMM YYYY',
    financialYear: 'April - March',
  })
  const [isSavingBusiness, setIsSavingBusiness] = useState(false)

  // 3. Security state
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmNewPassword: '',
  })
  const [passwordErrors, setPasswordErrors] = useState({})
  const [isSavingPassword, setIsSavingPassword] = useState(false)

  // 4. Backup & Restore state
  const fileInputRef = useRef(null)
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false)
  const [selectedBackup, setSelectedBackup] = useState(null)
  const [backupFileError, setBackupFileError] = useState('')
  const [confirmModalOpen, setConfirmModalOpen] = useState(false)
  const [isRestoringBackup, setIsRestoringBackup] = useState(false)

  const fetchSettingsData = useCallback(async (signal) => {
    const data = await getAdminSettings(signal)
    setCompanyForm({
      companyName: data.companyProfile?.companyName || '',
      mobileNumber: data.companyProfile?.mobileNumber || '',
      email: data.companyProfile?.email || '',
      address: data.companyProfile?.address || '',
    })
    setBusinessForm({
      currency: data.businessSettings?.currency || 'INR',
      dateFormat: data.businessSettings?.dateFormat || 'DD MMM YYYY',
      financialYear:
        data.businessSettings?.financialYear || 'April - March',
    })
    if (data.actorPermissions?.canEdit !== undefined) {
      setCanEditSettings(Boolean(data.actorPermissions.canEdit))
    }
    if (data.options) {
      setOptions({
        currencies: data.options.currencies || FALLBACK_CURRENCY_OPTIONS,
        dateFormats:
          data.options.dateFormats || FALLBACK_DATE_FORMAT_OPTIONS,
        financialYears:
          data.options.financialYears || FALLBACK_FINANCIAL_YEAR_OPTIONS,
      })
    }
  }, [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.resolve()
      .then(() => {
        if (!active) return null
        setIsLoading(true)
        setLoadError('')
        return fetchSettingsData(controller.signal)
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setLoadError(extractApiError(error, 'Unable to load system settings.'))
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [fetchSettingsData, reloadTick])

  const handleTabChange = (tabKey) => {
    setActiveTab(tabKey)
    setBanner({ type: '', message: '' })
  }

  // --- 1. Company Profile Handlers ---
  const handleCompanySubmit = async (e) => {
    e.preventDefault()
    if (!canEdit || isSavingCompany) return

    const nextErrors = {}
    const trimmedName = companyForm.companyName.trim()
    const trimmedAddress = companyForm.address.trim()
    const trimmedEmail = companyForm.email.trim().toLowerCase()

    if (trimmedName.length < 2) {
      nextErrors.companyName = 'Company name must be at least 2 characters.'
    }
    if (!normalizeMobileClient(companyForm.mobileNumber)) {
      nextErrors.mobileNumber = 'Enter a valid 10-digit Indian mobile number.'
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address.'
    }
    if (trimmedAddress.length < 5) {
      nextErrors.address = 'Address must be at least 5 characters.'
    }

    setCompanyErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setIsSavingCompany(true)
    setBanner({ type: '', message: '' })
    try {
      const res = await updateCompanyProfile({
        companyName: trimmedName,
        mobileNumber: companyForm.mobileNumber,
        email: trimmedEmail,
        address: trimmedAddress,
      })
      const updated = res.companyProfile
      setCompanyForm({
        companyName: updated.companyName || '',
        mobileNumber: updated.mobileNumber || '',
        email: updated.email || '',
        address: updated.address || '',
      })
      applyPreferences({ companyName: updated.companyName })
      setBanner({
        type: 'success',
        message: res.message || 'Company profile updated successfully.',
      })
    } catch (error) {
      setBanner({
        type: 'error',
        message: extractApiError(error, 'Failed to update company profile.'),
      })
    } finally {
      setIsSavingCompany(false)
    }
  }

  // --- 2. Business Settings Handlers ---
  const handleBusinessSubmit = async (e) => {
    e.preventDefault()
    if (!canEdit || isSavingBusiness) return

    setIsSavingBusiness(true)
    setBanner({ type: '', message: '' })
    try {
      const res = await updateBusinessSettings(businessForm)
      const saved = res.businessSettings
      setBusinessForm(saved)
      applyPreferences(saved)
      setBanner({
        type: 'success',
        message: res.message || 'Business settings saved successfully.',
      })
    } catch (error) {
      setBanner({
        type: 'error',
        message: extractApiError(error, 'Failed to save business settings.'),
      })
    } finally {
      setIsSavingBusiness(false)
    }
  }

  // --- 3. Security Handlers ---
  const handlePasswordSubmit = async (e) => {
    e.preventDefault()
    if (isSavingPassword) return

    const nextErrors = {}
    if (!passwordForm.currentPassword) {
      nextErrors.currentPassword = 'Current password is required.'
    }
    const strengthMsg = validateStrongPasswordClient(passwordForm.newPassword)
    if (!passwordForm.newPassword) {
      nextErrors.newPassword = 'New password is required.'
    } else if (strengthMsg) {
      nextErrors.newPassword = strengthMsg
    } else if (passwordForm.currentPassword === passwordForm.newPassword) {
      nextErrors.newPassword =
        'New password must be different from the current password.'
    }

    if (!passwordForm.confirmNewPassword) {
      nextErrors.confirmNewPassword = 'Confirm new password is required.'
    } else if (passwordForm.newPassword !== passwordForm.confirmNewPassword) {
      nextErrors.confirmNewPassword =
        'New password and confirm new password do not match.'
    }

    setPasswordErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setIsSavingPassword(true)
    setBanner({ type: '', message: '' })
    try {
      const res = await changeOwnPassword(passwordForm)
      if (res.accessToken) {
        setAccessToken(res.accessToken)
      }
      if (res.user) {
        setAuthenticatedUser(res.user)
      }
      setPasswordForm({
        currentPassword: '',
        newPassword: '',
        confirmNewPassword: '',
      })
      setPasswordErrors({})
      setBanner({
        type: 'success',
        message: res.message || 'Password updated successfully.',
      })
    } catch (error) {
      setBanner({
        type: 'error',
        message: extractApiError(error, 'Failed to change password.'),
      })
    } finally {
      setIsSavingPassword(false)
    }
  }

  // --- 4. Backup & Restore Handlers ---
  const handleDownloadBackup = async () => {
    if (isDownloadingBackup) return
    setIsDownloadingBackup(true)
    setBanner({ type: '', message: '' })
    try {
      const { blob, filename } = await downloadDatabaseBackup()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      setBanner({
        type: 'success',
        message: `Backup downloaded (${filename}).`,
      })
    } catch (error) {
      setBanner({
        type: 'error',
        message: extractApiError(error, 'Failed to download database backup.'),
      })
    } finally {
      setIsDownloadingBackup(false)
    }
  }

  const handleBackupFileSelect = async (e) => {
    const file = e.target.files?.[0]
    setBackupFileError('')
    setSelectedBackup(null)
    setBanner({ type: '', message: '' })

    if (!file) return

    if (!file.name.toLowerCase().endsWith('.json')) {
      setBackupFileError('Please select a valid .json backup file.')
      return
    }

    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      if (
        !parsed ||
        parsed.format !== 'loan-pro-backup' ||
        parsed.version !== 1 ||
        typeof parsed.checksum !== 'string' ||
        !parsed.tables ||
        typeof parsed.tables !== 'object'
      ) {
        setBackupFileError(
          'Invalid backup file structure. Select a valid Loan Pro backup file.'
        )
        return
      }
      setSelectedBackup({
        fileName: file.name,
        createdAt: parsed.createdAt || null,
        tableCount: parsed.tableCount ?? Object.keys(parsed.tables).length,
        totalRows:
          parsed.totalRows ??
          Object.values(parsed.tables).reduce(
            (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
            0
          ),
        payload: parsed,
      })
    } catch {
      setBackupFileError('Unable to read backup file. Ensure it is valid JSON.')
    }
  }

  const handleConfirmRestore = async () => {
    if (!selectedBackup || isRestoringBackup) return
    setIsRestoringBackup(true)
    setBanner({ type: '', message: '' })
    try {
      const res = await restoreDatabaseBackup({
        backup: selectedBackup.payload,
        confirmRestore: true,
      })
      setConfirmModalOpen(false)
      setSelectedBackup(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      await refreshPreferences().catch(() => {})
      await fetchSettingsData()
      setBanner({
        type: 'success',
        message:
          res.message ||
          `Database restored (${res.tablesRestored} tables, ${res.totalRowsRestored} records).`,
      })
    } catch (error) {
      setConfirmModalOpen(false)
      setBanner({
        type: 'error',
        message: extractApiError(error, 'Failed to restore database backup.'),
      })
    } finally {
      setIsRestoringBackup(false)
    }
  }

  return (
    <AdminLayout title="Settings">
      <div className={APP_UI.pageContainer}>
        {/* Page Header */}
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>Settings</h2>
        </div>

        {/* 4 Essential Tabs */}
        <div
          role="tablist"
          aria-label="Settings sections"
          className={APP_UI.tabList}
        >
          {visibleTabs.map(({ key, label, icon: Icon }) => {
            const isActive = activeTab === key
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleTabChange(key)}
                className={isActive ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            )
          })}
        </div>

        {banner.message ? (
          <StatusBanner
            type={banner.type}
            message={banner.message}
            onDismiss={() => setBanner({ type: '', message: '' })}
          />
        ) : null}

        {isLoading ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading settings..." />
          </section>
        ) : loadError ? (
          <section className={APP_UI.sectionCard}>
            <AppErrorState
              message={loadError}
              onRetry={() => setReloadTick((t) => t + 1)}
            />
          </section>
        ) : (
          <>
            {/* 1. Company Profile */}
            {activeTab === 'company' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Company Profile
                  </h3>
                </div>

                <form
                  onSubmit={handleCompanySubmit}
                  noValidate
                  className="flex flex-col gap-5 p-6"
                >
                  {!canEdit ? (
                    <StatusBanner
                      tone="info"
                      message="View-only mode: you do not have permission to edit Company Profile."
                    />
                  ) : null}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label htmlFor="settings-company-name" className={APP_UI.modalLabel}>
                        Company Name <span className="text-[#6B7280]">*</span>
                      </label>
                      <input
                        id="settings-company-name"
                        type="text"
                        value={companyForm.companyName}
                        onChange={(e) => {
                          setCompanyForm((p) => ({
                            ...p,
                            companyName: e.target.value,
                          }))
                          if (companyErrors.companyName) {
                            setCompanyErrors((p) => ({ ...p, companyName: '' }))
                          }
                        }}
                        disabled={!canEdit || isSavingCompany}
                        readOnly={!canEdit}
                        placeholder="Enter company name"
                        className={APP_UI.modalInput}
                      />
                      {companyErrors.companyName ? (
                        <p className="mt-1 text-xs font-medium text-[#111111]">
                          {companyErrors.companyName}
                        </p>
                      ) : null}
                    </div>

                    <div>
                      <label htmlFor="settings-company-mobile" className={APP_UI.modalLabel}>
                        Mobile Number <span className="text-[#6B7280]">*</span>
                      </label>
                      <input
                        id="settings-company-mobile"
                        type="tel"
                        value={companyForm.mobileNumber}
                        onChange={(e) => {
                          setCompanyForm((p) => ({
                            ...p,
                            mobileNumber: e.target.value,
                          }))
                          if (companyErrors.mobileNumber) {
                            setCompanyErrors((p) => ({
                              ...p,
                              mobileNumber: '',
                            }))
                          }
                        }}
                        disabled={!canEdit || isSavingCompany}
                        readOnly={!canEdit}
                        placeholder="10-digit mobile number"
                        className={APP_UI.modalInput}
                      />
                      {companyErrors.mobileNumber ? (
                        <p className="mt-1 text-xs font-medium text-[#111111]">
                          {companyErrors.mobileNumber}
                        </p>
                      ) : null}
                    </div>

                    <div>
                      <label htmlFor="settings-company-email" className={APP_UI.modalLabel}>
                        Email
                      </label>
                      <input
                        id="settings-company-email"
                        type="email"
                        value={companyForm.email}
                        onChange={(e) => {
                          setCompanyForm((p) => ({
                            ...p,
                            email: e.target.value,
                          }))
                          if (companyErrors.email) {
                            setCompanyErrors((p) => ({ ...p, email: '' }))
                          }
                        }}
                        disabled={!canEdit || isSavingCompany}
                        readOnly={!canEdit}
                        placeholder="company@example.com"
                        className={APP_UI.modalInput}
                      />
                      {companyErrors.email ? (
                        <p className="mt-1 text-xs font-medium text-[#111111]">
                          {companyErrors.email}
                        </p>
                      ) : null}
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="settings-company-address" className={APP_UI.modalLabel}>
                        Address <span className="text-[#6B7280]">*</span>
                      </label>
                      <textarea
                        id="settings-company-address"
                        rows={3}
                        value={companyForm.address}
                        onChange={(e) => {
                          setCompanyForm((p) => ({
                            ...p,
                            address: e.target.value,
                          }))
                          if (companyErrors.address) {
                            setCompanyErrors((p) => ({ ...p, address: '' }))
                          }
                        }}
                        disabled={!canEdit || isSavingCompany}
                        readOnly={!canEdit}
                        placeholder="Enter company address"
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB] disabled:text-[#6B7280]"
                      />
                      {companyErrors.address ? (
                        <p className="mt-1 text-xs font-medium text-[#111111]">
                          {companyErrors.address}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {canEdit ? (
                    <div className="flex justify-end border-t border-[#E5E7EB] pt-4">
                      <button
                        type="submit"
                        disabled={isSavingCompany}
                        className={APP_UI.btnPrimary}
                      >
                        {isSavingCompany ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isSavingCompany ? 'Saving...' : 'Save Company Profile'}
                        </span>
                      </button>
                    </div>
                  ) : null}
                </form>
              </section>
            ) : null}

            {/* 2. Business Settings */}
            {activeTab === 'business' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Business Settings
                  </h3>
                </div>

                <form
                  onSubmit={handleBusinessSubmit}
                  className="flex flex-col gap-5 p-6"
                >
                  {!canEdit ? (
                    <StatusBanner
                      tone="info"
                      message="View-only mode: you do not have permission to edit Business Settings."
                    />
                  ) : null}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="settings-currency" className={APP_UI.modalLabel}>
                        Currency <span className="text-[#6B7280]">*</span>
                      </label>
                      <select
                        id="settings-currency"
                        value={businessForm.currency}
                        onChange={(e) =>
                          setBusinessForm((p) => ({
                            ...p,
                            currency: e.target.value,
                          }))
                        }
                        disabled={!canEdit || isSavingBusiness}
                        className={APP_UI.modalInput}
                      >
                        {options.currencies.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="settings-date-format" className={APP_UI.modalLabel}>
                        Date Format <span className="text-[#6B7280]">*</span>
                      </label>
                      <select
                        id="settings-date-format"
                        value={businessForm.dateFormat}
                        onChange={(e) =>
                          setBusinessForm((p) => ({
                            ...p,
                            dateFormat: e.target.value,
                          }))
                        }
                        disabled={!canEdit || isSavingBusiness}
                        className={APP_UI.modalInput}
                      >
                        {options.dateFormats.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="settings-financial-year" className={APP_UI.modalLabel}>
                        Financial Year <span className="text-[#6B7280]">*</span>
                      </label>
                      <select
                        id="settings-financial-year"
                        value={businessForm.financialYear}
                        onChange={(e) =>
                          setBusinessForm((p) => ({
                            ...p,
                            financialYear: e.target.value,
                          }))
                        }
                        disabled={!canEdit || isSavingBusiness}
                        className={APP_UI.modalInput}
                      >
                        {options.financialYears.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {canEdit ? (
                    <div className="flex justify-end border-t border-[#E5E7EB] pt-4">
                      <button
                        type="submit"
                        disabled={isSavingBusiness}
                        className={APP_UI.btnPrimary}
                      >
                        {isSavingBusiness ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isSavingBusiness ? 'Saving...' : 'Save Business Settings'}
                        </span>
                      </button>
                    </div>
                  ) : null}
                </form>
              </section>
            ) : null}

            {/* 3. Security */}
            {activeTab === 'security' ? (
              <div className="flex flex-col gap-5">
                <section className={APP_UI.sectionCard}>
                  <div className={APP_UI.sectionCardHeader}>
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Change Password
                    </h3>
                  </div>

                  <form
                    onSubmit={handlePasswordSubmit}
                    noValidate
                    className="flex flex-col gap-5 p-6"
                  >
                    <div className="grid max-w-xl grid-cols-1 gap-4">
                      <PasswordField
                        id="settings-current-password"
                        label="Current Password"
                        value={passwordForm.currentPassword}
                        onChange={(e) => {
                          setPasswordForm((p) => ({
                            ...p,
                            currentPassword: e.target.value,
                          }))
                          if (passwordErrors.currentPassword) {
                            setPasswordErrors((p) => ({
                              ...p,
                              currentPassword: '',
                            }))
                          }
                        }}
                        error={passwordErrors.currentPassword}
                        required
                        compact
                        autoComplete="current-password"
                        disabled={isSavingPassword}
                      />

                      <PasswordField
                        id="settings-new-password"
                        label="New Password"
                        value={passwordForm.newPassword}
                        onChange={(e) => {
                          setPasswordForm((p) => ({
                            ...p,
                            newPassword: e.target.value,
                          }))
                          if (passwordErrors.newPassword) {
                            setPasswordErrors((p) => ({ ...p, newPassword: '' }))
                          }
                        }}
                        error={passwordErrors.newPassword}
                        required
                        compact
                        autoComplete="new-password"
                        disabled={isSavingPassword}
                      />

                      <PasswordField
                        id="settings-confirm-password"
                        label="Confirm New Password"
                        value={passwordForm.confirmNewPassword}
                        onChange={(e) => {
                          setPasswordForm((p) => ({
                            ...p,
                            confirmNewPassword: e.target.value,
                          }))
                          if (passwordErrors.confirmNewPassword) {
                            setPasswordErrors((p) => ({
                              ...p,
                              confirmNewPassword: '',
                            }))
                          }
                        }}
                        error={passwordErrors.confirmNewPassword}
                        required
                        compact
                        autoComplete="new-password"
                        disabled={isSavingPassword}
                      />
                    </div>

                    <div className="flex justify-end border-t border-[#E5E7EB] pt-4">
                      <button
                        type="submit"
                        disabled={isSavingPassword}
                        className={APP_UI.btnPrimary}
                      >
                        {isSavingPassword ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isSavingPassword ? 'Updating...' : 'Update Password'}
                        </span>
                      </button>
                    </div>
                  </form>
                </section>

                {isAdmin ? <AccountDeletionDangerZone /> : null}
              </div>
            ) : null}

            {/* 4. Backup & Restore */}
            {isAdmin && activeTab === 'backup' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Backup & Restore
                  </h3>
                </div>

                <div className="grid grid-cols-1 divide-y divide-[#E5E7EB] md:grid-cols-2 md:divide-x md:divide-y-0">
                  {/* Download Database Backup */}
                  <div className="flex flex-col justify-between gap-4 p-6">
                    <div>
                      <h4 className="text-sm font-semibold text-[#111111]">
                        Database Backup
                      </h4>
                      <p className="mt-1 text-xs text-[#6B7280]">
                        Download a complete JSON snapshot of the database.
                      </p>
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={handleDownloadBackup}
                        disabled={isDownloadingBackup}
                        className={APP_UI.btnPrimary}
                      >
                        {isDownloadingBackup ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isDownloadingBackup
                            ? 'Preparing Backup...'
                            : 'Download Backup'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Restore Database Backup */}
                  <div className="flex flex-col justify-between gap-4 p-6">
                    <div className="flex flex-col gap-3">
                      <div>
                        <h4 className="text-sm font-semibold text-[#111111]">
                          Restore Database
                        </h4>
                        <p className="mt-1 text-xs text-[#6B7280]">
                          Replace existing records from a valid JSON backup file.
                        </p>
                      </div>

                      <div>
                        <label htmlFor="settings-backup-file" className={APP_UI.modalLabel}>
                          Backup File (.json)
                        </label>
                        <input
                          ref={fileInputRef}
                          id="settings-backup-file"
                          type="file"
                          accept=".json,application/json"
                          onChange={handleBackupFileSelect}
                          disabled={isRestoringBackup}
                          className="block w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111111] file:mr-3 file:rounded-md file:border-0 file:bg-[#F3F4F6] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[#111111] hover:file:bg-[#E5E7EB]"
                        />
                        {backupFileError ? (
                          <p className="mt-1 text-xs font-medium text-[#111111]">
                            {backupFileError}
                          </p>
                        ) : null}
                        {selectedBackup ? (
                          <p className="mt-1.5 text-xs text-[#4B5563]">
                            Ready: <span className="font-medium text-[#111111]">{selectedBackup.fileName}</span>{' '}
                            ({selectedBackup.tableCount} tables, {selectedBackup.totalRows} records)
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={() => setConfirmModalOpen(true)}
                        disabled={!selectedBackup || isRestoringBackup}
                        className={APP_UI.btnOutlineDark}
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Restore Backup</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            ) : null}

            {/* Tab 5: Close Company Account (Primary Admin only — Company Closure workflow) */}
            {isAdmin && activeTab === 'closure' ? (
              <CompanyClosureSection />
            ) : null}
          </>
        )}

        {/* Restore Confirmation Modal */}
        <ModalShell
          isOpen={confirmModalOpen}
          title="Confirm Database Restore"
          size="sm"
          disabled={isRestoringBackup}
          onClose={() => setConfirmModalOpen(false)}
        >
          <div className={APP_UI.modalFormCompact}>
            <p className="text-xs leading-relaxed text-[#4B5563]">
              Restoring from this backup file will replace current database
              records with the snapshot contents. This action cannot be undone.
            </p>

            {selectedBackup ? (
              <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#4B5563]">
                <div className="flex justify-between gap-2 py-0.5">
                  <span>File</span>
                  <span className="truncate font-medium text-[#111111]">
                    {selectedBackup.fileName}
                  </span>
                </div>
                <div className="flex justify-between gap-2 py-0.5">
                  <span>Created At</span>
                  <span className="font-medium text-[#111111]">
                    {selectedBackup.createdAt
                      ? formatLoanDateTime(selectedBackup.createdAt)
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2 py-0.5">
                  <span>Snapshot Scope</span>
                  <span className="font-medium text-[#111111]">
                    {selectedBackup.tableCount} tables, {selectedBackup.totalRows} records
                  </span>
                </div>
              </div>
            ) : null}

            <div className={APP_UI.modalFooter}>
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                disabled={isRestoringBackup}
                className={APP_UI.btnSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                disabled={isRestoringBackup}
                className={APP_UI.btnPrimary}
              >
                {isRestoringBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {isRestoringBackup ? 'Restoring...' : 'Confirm Restore'}
                </span>
              </button>
            </div>
          </div>
        </ModalShell>
      </div>
    </AdminLayout>
  )
}
