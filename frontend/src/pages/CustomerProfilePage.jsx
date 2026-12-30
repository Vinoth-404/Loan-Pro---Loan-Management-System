import { useEffect, useId, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  Eye,
  FileText,
  History,
  Loader2,
  Pencil,
  Power,
  ShieldCheck,
  Upload,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react'
import AadhaarKycModal from '../components/customers/AadhaarKycModal'
import AadhaarKycSection from '../components/customers/AadhaarKycSection'
import CollectorAssignModal from '../components/customers/CollectorAssignModal'
import CustomerCredentialsSection from '../components/customers/CustomerCredentialsSection'
import CustomerFormModal from '../components/customers/CustomerFormModal'
import CustomerSecurityPanel from '../components/customers/CustomerSecurityPanel'
import CustomerSelfEditModal from '../components/customers/CustomerSelfEditModal'
import KycRejectModal from '../components/customers/KycRejectModal'
import KycUploadModal from '../components/customers/KycUploadModal'
import AdminLayout from '../components/dashboard/AdminLayout'
import { AppEmptyState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import {
  assignCollector,
  fetchAadhaarKycFileBlob,
  fetchKycDocumentBlob,
  getCustomerProfile,
  getOwnCustomerProfile,
  purgeAadhaarKycDocuments,
  rejectKycDocument,
  reviewAadhaarKyc,
  submitAadhaarKyc,
  updateCustomer,
  updateCustomerStatus,
  updateOwnCustomerProfile,
  uploadKycDocument,
  verifyKycDocument,
} from '../services/customerService'
import { formatKycStatusLabel } from '../utils/kycValidation'
import {
  formatLoanDateTime as formatDateTime,
  INR_FORMATTER,
} from '../utils/loanFormat'
import { getPortalBasePath } from '../utils/portalPaths'

const PROFILE_TABS = [
  { key: 'personal', label: 'Personal Details' },
  { key: 'kyc', label: 'KYC Documents' },
  { key: 'loans', label: 'Loan History' },
  { key: 'repayments', label: 'Repayment History' },
  { key: 'collateral', label: 'Collateral / Security' },
  { key: 'collector', label: 'Assigned Collector' },
  { key: 'activity', label: 'Account Activity' },
  { key: 'security', label: 'Security & Password' },
]

function formatFinancialCurrency(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
    ? INR_FORMATTER.format(Number(value))
    : '—'
}

function DetailItem({ label, value }) {
  return (
    <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
      <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </dt>
      <dd className="mt-1 text-sm font-medium text-[#111111]">
        {value || <span className="text-[#9CA3AF]">Not provided</span>}
      </dd>
    </div>
  )
}

function DocumentPreviewDialog({ preview, onClose }) {
  const dialogRef = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (preview) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [preview])

  if (!preview) return null

  const isPdf = preview.mimeType === 'application/pdf'

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[92dvh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto overscroll-contain rounded-xl border border-[#E5E7EB] bg-white p-0 text-[#111111] shadow-2xl backdrop:bg-black/60 sm:max-h-[90vh] sm:w-[calc(100%-2rem)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-4 py-3 sm:px-6 sm:py-4">
        <div className="min-w-0">
          <h2 id={titleId} className="truncate text-sm font-semibold text-[#111111]">
            {preview.documentTypeName} — {preview.fileName}
          </h2>
          <p className="truncate text-xs text-[#6B7280]">{preview.mimeType}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <a
            href={preview.url}
            download={preview.fileName}
            className="inline-flex h-10 items-center rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111111] hover:border-[#111111] sm:h-8"
          >
            Download
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document preview"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#4B5563] hover:border-[#111111] hover:text-[#111111] sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex max-h-[75vh] items-center justify-center overflow-auto bg-[#FAFAFA] p-4">
        {isPdf ? (
          <iframe
            title={preview.fileName}
            src={preview.url}
            className="h-[68vh] w-full rounded border border-[#E5E7EB] bg-white"
          />
        ) : (
          <img
            src={preview.url}
            alt={preview.fileName}
            className="max-h-[68vh] max-w-full rounded border border-[#E5E7EB] bg-white object-contain"
          />
        )}
      </div>
    </dialog>
  )
}

export default function CustomerProfilePage({ selfMode = false }) {
  const { customerId } = useParams()
  const { user } = useAuth()
  const isCollectorUser = user?.role === 'Collector'
  const isCustomerSelf = Boolean(
    selfMode || (!customerId && user?.role === 'Customer'),
  )
  const visibleTabs = isCustomerSelf
    ? PROFILE_TABS.filter(
        (tab) => tab.key !== 'collector' && tab.key !== 'activity',
      )
    : PROFILE_TABS.filter((tab) => tab.key !== 'security')

  const [activeTab, setActiveTab] = useState('personal')
  const [profileData, setProfileData] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [actionBanner, setActionBanner] = useState(null)

  const [isTogglingStatus, setIsTogglingStatus] = useState(false)
  const [reviewingDocId, setReviewingDocId] = useState(null)
  const [revealedDocIds, setRevealedDocIds] = useState({})

  const [editModalSeq, setEditModalSeq] = useState({ open: false, seq: 0 })
  const [uploadModalSeq, setUploadModalSeq] = useState({ open: false, seq: 0 })
  const [aadhaarModalSeq, setAadhaarModalSeq] = useState({ open: false, seq: 0 })
  const [assignModalSeq, setAssignModalSeq] = useState({ open: false, seq: 0 })
  const [rejectModal, setRejectModal] = useState({
    open: false,
    doc: null,
    seq: 0,
  })
  const [previewDoc, setPreviewDoc] = useState(null)

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    const fetchProfile = isCustomerSelf
      ? getOwnCustomerProfile(controller.signal)
      : getCustomerProfile(customerId, controller.signal)

    fetchProfile
      .then((data) => {
        if (!active) return
        setProfileData(data)
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(error, 'Unable to load customer profile.'),
          )
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [customerId, isCustomerSelf])

  useEffect(() => {
    return () => {
      if (previewDoc?.url) {
        URL.revokeObjectURL(previewDoc.url)
      }
    }
  }, [previewDoc])

  const customer = profileData?.customer || null
  const kycDocuments = profileData?.kycDocuments || []
  const kycHistory = profileData?.kycHistory || []
  const aadhaarVerifications = profileData?.aadhaarVerifications || []
  const collectorHistory = profileData?.collectorHistory || []
  const auditLogs = profileData?.auditLogs || []
  const loanHistory = profileData?.loanHistory || []
  const repaymentHistory = profileData?.repaymentHistory || []
  const collaterals = profileData?.collaterals || []
  const financialSummary = profileData?.financialSummary || null
  const collectors = profileData?.collectors || []
  const documentTypes = profileData?.documentTypes || []
  const actorPermissions = profileData?.actorPermissions || {
    canCreate: false,
    canEdit: false,
    canToggleStatus: false,
    canAssignCollector: false,
    canManageCredentials: false,
    canViewCredentials: false,
    canGenerateCredentials: false,
    canResetCredentials: false,
  }

  async function refreshProfile() {
    const fresh = isCustomerSelf
      ? await getOwnCustomerProfile()
      : await getCustomerProfile(customerId)
    setProfileData(fresh)
  }

  async function handleSaveEdit(payload) {
    const response = await updateCustomer(customer.id, payload)
    await refreshProfile()
    setActionBanner({
      tone: 'info',
      title: 'Customer details updated',
      message: response.message,
    })
  }

  async function handleSaveSelfEdit(payload) {
    const response = await updateOwnCustomerProfile(payload)
    setProfileData(response)
    setActionBanner({
      tone: 'info',
      title: 'Profile updated',
      message: response.message,
    })
  }

  async function handleToggleStatus() {
    if (!customer || isTogglingStatus) return
    setIsTogglingStatus(true)
    setActionBanner(null)
    setErrorMessage('')
    try {
      const nextActive = customer.accountStatus !== 'Active'
      const response = await updateCustomerStatus(customer.id, nextActive)
      await refreshProfile()
      setActionBanner({
        tone: 'info',
        title: nextActive ? 'Account activated' : 'Account deactivated',
        message: response.message,
      })
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Failed to update customer status.'),
      )
    } finally {
      setIsTogglingStatus(false)
    }
  }

  async function handleUploadKyc(payload) {
    const response = await uploadKycDocument(customer.id, payload)
    setProfileData(response)
    setActionBanner({
      tone: 'info',
      title: 'Document uploaded',
      message: response.message,
    })
  }

  async function handleVerifyKyc(docId) {
    if (reviewingDocId) return
    setReviewingDocId(docId)
    setActionBanner(null)
    setErrorMessage('')
    try {
      const response = await verifyKycDocument(customer.id, docId)
      setProfileData(response)
      setActionBanner({
        tone: 'info',
        title: 'KYC verified',
        message: response.message,
      })
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Failed to verify KYC document.'))
    } finally {
      setReviewingDocId(null)
    }
  }

  async function handleRejectKyc(docId, reason) {
    const response = await rejectKycDocument(customer.id, docId, reason)
    setProfileData(response)
    setActionBanner({
      tone: 'info',
      title: 'KYC rejected',
      message: response.message,
    })
  }

  async function handleViewDocument(doc, side = 'front') {
    setErrorMessage('')
    try {
      const blob = await fetchKycDocumentBlob(customer.id, doc.id, side)
      if (previewDoc?.url) {
        URL.revokeObjectURL(previewDoc.url)
      }
      const objectUrl = URL.createObjectURL(blob)
      const isBack = side === 'back'
      setPreviewDoc({
        url: objectUrl,
        fileName: isBack ? doc.backFileName : doc.fileName,
        mimeType: isBack ? doc.backMimeType : doc.mimeType,
        documentTypeName: `${doc.documentTypeName} (${isBack ? 'Back Side' : 'Front Side'})`,
      })
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Unable to load KYC document preview.'),
      )
    }
  }

  function toggleRevealDocNumber(docId) {
    setRevealedDocIds((prev) => ({ ...prev, [docId]: !prev[docId] }))
  }

  function closePreview() {
    if (previewDoc?.url) {
      URL.revokeObjectURL(previewDoc.url)
    }
    setPreviewDoc(null)
  }

  async function handleAssignCollector(payload) {
    const response = await assignCollector(customer.id, payload)
    setProfileData(response)
    setActionBanner({
      tone: 'info',
      title: 'Collector updated',
      message: response.message,
    })
  }

  async function handleSubmitAadhaarKyc(payload) {
    const response = await submitAadhaarKyc(customer.id, payload)
    setProfileData(response)
    setActionBanner({
      tone: 'info',
      title: 'Aadhaar KYC processed',
      message: response.message,
    })
  }

  async function handleViewAadhaarFile(item, kind, fileName, mimeType) {
    setErrorMessage('')
    try {
      const blob = await fetchAadhaarKycFileBlob(customer.id, item.id, kind)
      if (previewDoc?.url) {
        URL.revokeObjectURL(previewDoc.url)
      }
      const objectUrl = URL.createObjectURL(blob)
      setPreviewDoc({
        url: objectUrl,
        fileName,
        mimeType,
        documentTypeName: `Aadhaar KYC (${kind === 'photo' ? 'Customer Photo' : 'Aadhaar Document'})`,
      })
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Unable to load encrypted KYC file.'),
      )
    }
  }

  async function handleReviewAadhaarKyc(verificationId, payload) {
    const response = await reviewAadhaarKyc(customer.id, verificationId, payload)
    setProfileData(response)
    setActionBanner({
      tone: 'info',
      title: 'Aadhaar KYC reviewed',
      message: response.message,
    })
  }

  async function handlePurgeAadhaarFiles(verificationId) {
    setErrorMessage('')
    try {
      const response = await purgeAadhaarKycDocuments(customer.id, verificationId)
      setProfileData(response)
      setActionBanner({
        tone: 'info',
        title: 'Sensitive files purged',
        message: response.message,
      })
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Failed to purge stored files.'))
    }
  }

  return (
    <AdminLayout
      title={
        isCustomerSelf
          ? 'My Profile'
          : customer
            ? `${customer.fullName}`
            : 'Customer Profile'
      }
    >
      <div className={APP_UI.pageContainer}>
        {/* Back Breadcrumb */}
        {!isCustomerSelf ? (
          <div>
            <Link
              to={
                isCollectorUser
                  ? '/dashboard/my-customers'
                  : `${getPortalBasePath(user?.role)}/customers`
              }
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#111111]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {isCollectorUser ? 'Back to My Customers' : 'Back to Customers'}
            </Link>
          </div>
        ) : null}

        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Customer profile error"
            message={errorMessage}
          />
        ) : null}

        {actionBanner ? (
          <StatusBanner
            tone={actionBanner.tone}
            title={actionBanner.title}
            message={actionBanner.message}
          />
        ) : null}

        {isLoading ? (
          <section className={APP_UI.sectionCard}>
            <AppLoadingState message="Loading customer profile..." />
          </section>
        ) : !customer ? (
          <section className={APP_UI.sectionCard}>
            <AppEmptyState message="Customer profile could not be found." />
          </section>
        ) : (
          <>
            {/* Customer Profile Summary Header */}
            <section className={APP_UI.detailSectionCard}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#111111]">
                      {customer.customerCode}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        customer.accountStatus === 'Active'
                          ? 'bg-[#111111] text-white'
                          : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                      }`}
                    >
                      {customer.accountStatus}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        customer.kycStatus === 'Verified'
                          ? 'bg-[#111111] text-white'
                          : customer.kycStatus === 'Failed' ||
                              customer.kycStatus === 'Rejected'
                            ? 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                            : 'border border-[#111111] bg-white text-[#111111]'
                      }`}
                    >
                      KYC: {formatKycStatusLabel(customer.kycStatus)}
                    </span>
                  </div>

                  <h2 className="mt-2.5 text-xl font-semibold text-[#111111]">
                    {customer.fullName}
                  </h2>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    @{customer.username} &middot; {customer.mobileNumber}
                    {!isCustomerSelf
                      ? customer.assignedCollectorName
                        ? ` · Collector: ${customer.assignedCollectorName}`
                        : ' · Collector: Unassigned'
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isCustomerSelf ? (
                    <button
                      type="button"
                      onClick={() =>
                        setEditModalSeq((prev) => ({
                          open: true,
                          seq: prev.seq + 1,
                        }))
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111111] hover:border-[#111111] hover:bg-[#FAFAFA]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit Contact &amp; Address
                    </button>
                  ) : actorPermissions.canEdit ? (
                    <button
                      type="button"
                      onClick={() =>
                        setEditModalSeq((prev) => ({
                          open: true,
                          seq: prev.seq + 1,
                        }))
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111111] hover:border-[#111111] hover:bg-[#FAFAFA]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit Customer
                    </button>
                  ) : null}

                  {actorPermissions.canAssignCollector ? (
                    <button
                      type="button"
                      onClick={() =>
                        setAssignModalSeq((prev) => ({
                          open: true,
                          seq: prev.seq + 1,
                        }))
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111111] hover:border-[#111111] hover:bg-[#FAFAFA]"
                    >
                      <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {customer.assignedCollectorId
                        ? 'Reassign Collector'
                        : 'Assign Collector'}
                    </button>
                  ) : null}

                  {actorPermissions.canToggleStatus ? (
                    <button
                      type="button"
                      onClick={handleToggleStatus}
                      disabled={isTogglingStatus}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3.5 text-xs font-medium text-[#111111] hover:bg-[#F3F4F6] disabled:opacity-50"
                    >
                      {isTogglingStatus ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {customer.accountStatus === 'Active'
                        ? 'Deactivate'
                        : 'Activate'}
                    </button>
                  ) : null}
                </div>
              </div>
            </section>

            {/* Financial Overview */}
            <section
              aria-label="Financial overview"
              className={APP_UI.detailSectionCard}
            >
              <div className={APP_UI.detailSectionHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Financial Overview
                </h3>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-4 min-[400px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  {
                    label: 'Total Loans',
                    value:
                      financialSummary?.totalLoans !== null &&
                      financialSummary?.totalLoans !== undefined
                        ? String(financialSummary.totalLoans)
                        : '—',
                    isUnavailable:
                      financialSummary?.totalLoans === null ||
                      financialSummary?.totalLoans === undefined,
                  },
                  {
                    label: 'Total Borrowed',
                    value: formatFinancialCurrency(
                      financialSummary?.totalBorrowed
                    ),
                    isUnavailable:
                      financialSummary?.totalBorrowed === null ||
                      financialSummary?.totalBorrowed === undefined,
                  },
                  {
                    label: 'Total Repaid',
                    value: formatFinancialCurrency(
                      financialSummary?.totalRepaid
                    ),
                    isUnavailable:
                      financialSummary?.totalRepaid === null ||
                      financialSummary?.totalRepaid === undefined,
                  },
                  {
                    label: 'Pending Amount',
                    value: formatFinancialCurrency(
                      financialSummary?.pendingAmount
                    ),
                    isUnavailable:
                      financialSummary?.pendingAmount === null ||
                      financialSummary?.pendingAmount === undefined,
                  },
                  {
                    label: 'Overdue Amount',
                    value: formatFinancialCurrency(
                      financialSummary?.overdueAmount
                    ),
                    isUnavailable:
                      financialSummary?.overdueAmount === null ||
                      financialSummary?.overdueAmount === undefined,
                  },
                  {
                    label: 'Outstanding Penalty',
                    value: formatFinancialCurrency(
                      financialSummary?.outstandingPenalty
                    ),
                    isUnavailable:
                      financialSummary?.outstandingPenalty === null ||
                      financialSummary?.outstandingPenalty === undefined,
                  },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-3"
                  >
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                      {metric.label}
                    </dt>
                    <dd
                      className={`mt-1.5 font-semibold tabular-nums ${
                        metric.isUnavailable
                          ? 'text-xs text-[#6B7280]'
                          : 'text-sm text-[#111111]'
                      }`}
                    >
                      {metric.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            {/* Section Tabs */}
            <nav aria-label="Customer profile sections" className="overflow-x-auto">
              <div role="tablist" className="flex min-w-max gap-2">
                {visibleTabs.map((tab) => {
                  const isSelected = activeTab === tab.key
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => setActiveTab(tab.key)}
                      className={
                        isSelected ? APP_UI.tabBtnActive : APP_UI.tabBtnInactive
                      }
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>
            </nav>

            {/* Tab Panels */}
            {activeTab === 'personal' ? (
              <div className="flex flex-col gap-5">
                <section className={APP_UI.detailSectionCard}>
                  <h3 className="border-b border-[#E5E7EB] pb-3 text-sm font-semibold text-[#111111]">
                    Personal Details
                  </h3>
                  <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <DetailItem label="Customer ID" value={customer.customerCode} />
                    <DetailItem label="Full Name" value={customer.fullName} />
                    <DetailItem
                      label="Mobile Number"
                      value={customer.mobileNumber}
                    />
                    <DetailItem
                      label="Username"
                      value={`@${customer.username}`}
                    />
                    <DetailItem label="Email" value={customer.email} />
                    <DetailItem
                      label="Date of Birth"
                      value={customer.dateOfBirth}
                    />
                    <DetailItem label="Gender" value={customer.gender} />
                    <DetailItem
                      label="Registered On"
                      value={formatDateTime(customer.createdAt)}
                    />
                    <DetailItem
                      label="Last Login"
                      value={formatDateTime(customer.lastLoginAt)}
                    />
                  </dl>

                  <h3 className="mt-6 border-b border-[#E5E7EB] pb-3 text-sm font-semibold text-[#111111]">
                    Address Details
                  </h3>
                  <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <DetailItem label="Door Number" value={customer.doorNumber} />
                    <DetailItem label="Street" value={customer.street} />
                    <DetailItem
                      label="Area / Village"
                      value={customer.areaVillage}
                    />
                    <DetailItem label="City" value={customer.city} />
                    <DetailItem label="District" value={customer.district} />
                    <DetailItem label="State" value={customer.state} />
                    <DetailItem label="PIN Code" value={customer.pinCode} />
                  </dl>
                </section>

                {(user?.role === 'Admin' || user?.role === 'Manager') &&
                (actorPermissions.canViewCredentials ||
                  actorPermissions.canGenerateCredentials ||
                  actorPermissions.canResetCredentials) ? (
                  <CustomerCredentialsSection
                    customer={customer}
                    canViewCredentials={Boolean(
                      actorPermissions.canViewCredentials,
                    )}
                    canGenerateCredentials={Boolean(
                      actorPermissions.canGenerateCredentials,
                    )}
                    canResetCredentials={Boolean(
                      actorPermissions.canResetCredentials,
                    )}
                    onCredentialsUpdated={(updatedCustomer) =>
                      setProfileData((prev) =>
                        prev ? { ...prev, customer: updatedCustomer } : prev,
                      )
                    }
                  />
                ) : null}
              </div>
            ) : null}

            {activeTab === 'kyc' ? (
              <div className="flex flex-col gap-5">
                <AadhaarKycSection
                  customerName={customer.fullName}
                  verifications={aadhaarVerifications}
                  canUpload={
                    actorPermissions.canCreate || user?.role === 'Customer'
                  }
                  isAdmin={user?.role === 'Admin'}
                  onOpenUpload={() =>
                    setAadhaarModalSeq((prev) => ({
                      open: true,
                      seq: prev.seq + 1,
                    }))
                  }
                  onViewFile={handleViewAadhaarFile}
                  onReviewDecision={handleReviewAadhaarKyc}
                  onPurgeFiles={handlePurgeAadhaarFiles}
                />

                <section className={APP_UI.sectionCard}>
                  <div className={APP_UI.sectionCardHeader}>
                    <h3 className="text-sm font-semibold text-[#111111]">
                      KYC Documents
                    </h3>

                    {actorPermissions.canUploadKyc &&
                    customer?.kycStatus !== 'Verified' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setUploadModalSeq((prev) => ({
                            open: true,
                            seq: prev.seq + 1,
                          }))
                        }
                        className={APP_UI.btnPrimary}
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        Upload Document
                      </button>
                    ) : null}
                  </div>

                  <div className="overflow-x-auto">
                    <table className={APP_UI.table}>
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Document Type</th>
                          <th className={APP_UI.tableHeadCell}>Document Number</th>
                          <th className={APP_UI.tableHeadCell}>Uploaded Files</th>
                          <th className={APP_UI.tableHeadCell}>Status</th>
                          <th className={APP_UI.tableHeadCell}>Review Details</th>
                          <th className={APP_UI.tableHeadCellRight}>Actions</th>
                        </tr>
                      </thead>
                      <tbody className={APP_UI.tableBody}>
                        {kycDocuments.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="p-0">
                              <AppEmptyState
                                icon={FileText}
                                message="No KYC documents uploaded"
                              />
                            </td>
                          </tr>
                        ) : (
                          kycDocuments.map((doc) => {
                            const maskedNumber =
                              doc.documentNumberMasked || doc.documentNumber || '—'
                            const isAadhaarDoc =
                              /AADHAAR|AADHAR|ADHAR|\bUID\b/i.test(
                                `${doc.documentTypeCode || ''} ${doc.documentTypeName || ''}`,
                              )
                            const hasRevealablePlaintext =
                              !isAadhaarDoc &&
                              doc.documentNumber &&
                              doc.documentNumberMasked &&
                              doc.documentNumber !== doc.documentNumberMasked
                            const isRevealed = Boolean(revealedDocIds[doc.id])

                            return (
                              <tr key={doc.id} className={APP_UI.tableBodyRow}>
                                <td className={APP_UI.tableCellStrong}>
                                  {doc.documentTypeName}
                                </td>
                                <td className="px-4 py-3 font-mono text-[#111111]">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate">
                                      {isRevealed
                                        ? doc.documentNumber
                                        : maskedNumber}
                                    </span>
                                    {hasRevealablePlaintext ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          toggleRevealDocNumber(doc.id)
                                        }
                                        className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#4B5563] hover:border-[#111111] hover:text-[#111111]"
                                      >
                                        {isRevealed ? 'Hide' : 'Show'}
                                      </button>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-[#4B5563]">
                                  <div className="truncate">Front: {doc.fileName}</div>
                                  {doc.hasBackSide ? (
                                    <div className="truncate text-[11px] text-[#6B7280]">
                                      Back: {doc.backFileName}
                                    </div>
                                  ) : null}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-flex max-w-full truncate items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                      doc.verificationStatus === 'Verified'
                                        ? 'bg-[#111111] text-white'
                                        : doc.verificationStatus === 'Rejected'
                                          ? 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                                          : 'border border-[#111111] bg-white text-[#111111]'
                                    }`}
                                  >
                                    {doc.verificationStatus}
                                  </span>
                                </td>
                                <td className={APP_UI.tableCellWrap}>
                                  {doc.verificationStatus === 'Rejected' &&
                                  doc.rejectionReason
                                    ? `Reason: ${doc.rejectionReason}`
                                    : doc.verifiedByName
                                      ? `${doc.verifiedByName} · ${formatDateTime(doc.verifiedAt)}`
                                      : `Uploaded ${formatDateTime(doc.createdAt)}`}
                                </td>
                                <td className={APP_UI.tableCellActions}>
                                  <div className={APP_UI.tableActionsWrap}>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleViewDocument(doc, 'front')
                                      }
                                      className={APP_UI.rowBtn}
                                    >
                                      <Eye
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                      Front
                                    </button>

                                    {doc.hasBackSide ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleViewDocument(doc, 'back')
                                        }
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
                                      >
                                        <Eye
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        Back
                                      </button>
                                    ) : null}

                                    {actorPermissions.canVerifyKyc &&
                                    doc.verificationStatus !== 'Verified' &&
                                    !(
                                      isAadhaarDoc &&
                                      aadhaarVerifications.length > 0
                                    ) ? (
                                      <button
                                        type="button"
                                        onClick={() => handleVerifyKyc(doc.id)}
                                        disabled={reviewingDocId === doc.id}
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111111] px-2.5 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
                                      >
                                        <CheckCircle2
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        Approve
                                      </button>
                                    ) : null}

                                    {actorPermissions.canVerifyKyc &&
                                    doc.verificationStatus !== 'Rejected' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRejectModal((prev) => ({
                                            open: true,
                                            doc,
                                            seq: prev.seq + 1,
                                          }))
                                        }
                                        disabled={reviewingDocId === doc.id}
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
                                      >
                                        <XCircle
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        Reject
                                      </button>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* KYC Verification History */}
                <section className={APP_UI.sectionCard}>
                  <div className={APP_UI.sectionCardHeader}>
                    <div className="flex items-center gap-2">
                      <History
                        className="h-4 w-4 text-[#111111]"
                        aria-hidden="true"
                      />
                      <h3 className="text-sm font-semibold text-[#111111]">
                        KYC Verification History
                      </h3>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className={APP_UI.table}>
                      <thead>
                        <tr className={APP_UI.tableHeadRow}>
                          <th className={APP_UI.tableHeadCell}>Timestamp</th>
                          <th className={APP_UI.tableHeadCell}>Document</th>
                          <th className={APP_UI.tableHeadCell}>Action</th>
                          <th className={APP_UI.tableHeadCell}>Status Change</th>
                          <th className={APP_UI.tableHeadCell}>Remarks</th>
                          <th className={APP_UI.tableHeadCell}>Reviewed By</th>
                        </tr>
                      </thead>
                      <tbody className={APP_UI.tableBody}>
                        {kycHistory.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="p-0">
                              <AppEmptyState
                                icon={History}
                                message="No KYC verification events recorded yet."
                              />
                            </td>
                          </tr>
                        ) : (
                          kycHistory.map((item) => (
                            <tr key={item.id} className={APP_UI.tableBodyRow}>
                              <td className={APP_UI.tableCell}>
                                {formatDateTime(item.createdAt)}
                              </td>
                              <td className={APP_UI.tableCellStrong}>
                                {item.documentTypeName}{' '}
                                {item.documentNumberMasked ? (
                                  <span className="font-mono text-[#6B7280]">
                                    ({item.documentNumberMasked})
                                  </span>
                                ) : null}
                              </td>
                              <td className={APP_UI.tableCellStrong}>
                                {item.action}
                              </td>
                              <td className={APP_UI.tableCell}>
                                {item.previousStatus
                                  ? `${item.previousStatus} → ${item.nextStatus}`
                                  : item.nextStatus}
                              </td>
                              <td className={APP_UI.tableCellWrap}>
                                {item.remarks || '—'}
                              </td>
                              <td className={APP_UI.tableCell}>
                                {item.actorName}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            ) : null}

            {activeTab === 'loans' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <Wallet
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Loan History
                    </h3>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Loan ID</th>
                        <th className={APP_UI.tableHeadCell}>Loan Type</th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Loan Amount
                        </th>
                        <th className={APP_UI.tableHeadCell}>
                          Loan Start Date
                        </th>
                        <th className={APP_UI.tableHeadCell}>
                          Interest Type
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Interest Rate
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Pending Amount
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Overdue Amount
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>Penalty</th>
                        <th className={APP_UI.tableHeadCell}>Loan Status</th>
                        <th className={APP_UI.tableHeadCellRight}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {loanHistory.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="p-0">
                            <AppEmptyState
                              icon={Wallet}
                              message="No loans found"
                            />
                          </td>
                        </tr>
                      ) : (
                        loanHistory.map((loan, index) => (
                          <tr
                            key={loan.id ?? `${loan.loanId}-${index}`}
                            className={APP_UI.tableBodyRow}
                          >
                            <td className="truncate px-4 py-3 font-mono font-medium text-[#111111]">
                              {loan.loanId || '—'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {loan.loanType || '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {loan.loanAmount !== null &&
                              loan.loanAmount !== undefined
                                ? INR_FORMATTER.format(loan.loanAmount)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {formatDateTime(loan.loanStartDate)}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {loan.interestType || '—'}
                            </td>
                            <td className="truncate px-4 py-3 text-right tabular-nums text-[#4B5563]">
                              {loan.interestRate !== null &&
                              loan.interestRate !== undefined
                                ? `${loan.interestRate}%`
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {loan.pendingAmount !== null &&
                              loan.pendingAmount !== undefined
                                ? INR_FORMATTER.format(loan.pendingAmount)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {loan.overdueAmount !== null &&
                              loan.overdueAmount !== undefined
                                ? INR_FORMATTER.format(loan.overdueAmount)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {loan.penalty !== null &&
                              loan.penalty !== undefined
                                ? INR_FORMATTER.format(loan.penalty)
                                : '—'}
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex max-w-full truncate items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                                {loan.loanStatus || '—'}
                              </span>
                            </td>
                            <td className={APP_UI.tableCellActions}>
                              {loan.id ? (
                                <Link
                                  to={`${getPortalBasePath(user?.role)}/loans/${loan.id}`}
                                  className={APP_UI.rowBtn}
                                >
                                  View Loan
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  disabled
                                  className={APP_UI.rowBtn}
                                >
                                  View Loan
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {activeTab === 'repayments' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <CalendarCheck
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Repayment History
                    </h3>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>
                          Receipt Number
                        </th>
                        <th className={APP_UI.tableHeadCell}>Loan ID</th>
                        <th className={APP_UI.tableHeadCell}>
                          Payment Date
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Principal Paid
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Interest Paid
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Penalty Paid
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Total Paid
                        </th>
                        <th className={APP_UI.tableHeadCell}>
                          Payment Method
                        </th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {repaymentHistory.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="p-0">
                            <AppEmptyState
                              icon={CalendarCheck}
                              message="No repayments found"
                            />
                          </td>
                        </tr>
                      ) : (
                        repaymentHistory.map((item, index) => (
                          <tr
                            key={item.id ?? `${item.receiptNumber}-${index}`}
                            className={APP_UI.tableBodyRow}
                          >
                            <td className="truncate px-4 py-3 font-mono font-medium text-[#111111]">
                              {item.receiptNumber || '—'}
                            </td>
                            <td className="truncate px-4 py-3 font-mono text-[#4B5563]">
                              {item.loanId || '—'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {formatDateTime(item.paymentDate)}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {item.principalPaid !== null &&
                              item.principalPaid !== undefined
                                ? INR_FORMATTER.format(item.principalPaid)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {item.interestPaid !== null &&
                              item.interestPaid !== undefined
                                ? INR_FORMATTER.format(item.interestPaid)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {item.penaltyPaid !== null &&
                              item.penaltyPaid !== undefined
                                ? INR_FORMATTER.format(item.penaltyPaid)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {item.totalPaid !== null &&
                              item.totalPaid !== undefined
                                ? INR_FORMATTER.format(item.totalPaid)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {item.paymentMethod || '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {activeTab === 'collateral' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Collateral / Security
                    </h3>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>
                          Security Type
                        </th>
                        <th className={APP_UI.tableHeadCellRight}>
                          Estimated Value
                        </th>
                        <th className={APP_UI.tableHeadCell}>
                          Document / Photo
                        </th>
                        <th className={APP_UI.tableHeadCell}>
                          Verification Status
                        </th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {collaterals.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="p-0">
                            <AppEmptyState
                              icon={ShieldCheck}
                              message="No collateral records found"
                            />
                          </td>
                        </tr>
                      ) : (
                        collaterals.map((item, index) => (
                          <tr
                            key={item.id ?? `collateral-${index}`}
                            className={APP_UI.tableBodyRow}
                          >
                            <td className={APP_UI.tableCellStrong}>
                              {item.securityType || '—'}
                            </td>
                            <td className={APP_UI.tableCellAmount}>
                              {item.estimatedValue !== null &&
                              item.estimatedValue !== undefined
                                ? INR_FORMATTER.format(item.estimatedValue)
                                : '—'}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {item.documentName || item.documentUrl || '—'}
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex max-w-full truncate items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                                {item.verificationStatus || 'Pending'}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {!isCustomerSelf && activeTab === 'collector' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Assigned Collector
                  </h3>

                  {actorPermissions.canAssignCollector ? (
                    <button
                      type="button"
                      onClick={() =>
                        setAssignModalSeq((prev) => ({
                          open: true,
                          seq: prev.seq + 1,
                        }))
                      }
                      className={APP_UI.btnPrimary}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {customer.assignedCollectorId
                        ? 'Reassign Collector'
                        : 'Assign Collector'}
                    </button>
                  ) : null}
                </div>

                <dl className="grid grid-cols-1 gap-4 border-b border-[#E5E7EB] px-4 py-5 sm:grid-cols-3">
                  <DetailItem
                    label="Collector Name"
                    value={customer.assignedCollectorName || 'Unassigned'}
                  />
                  <DetailItem
                    label="Mobile Number"
                    value={customer.assignedCollectorMobile || '—'}
                  />
                  <DetailItem
                    label="Assignment Date"
                    value={
                      collectorHistory[0]?.assignedAt
                        ? formatDateTime(collectorHistory[0].assignedAt)
                        : '—'
                    }
                  />
                </dl>

                <div className="border-b border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Assignment History
                  </h4>
                </div>

                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Date</th>
                        <th className={APP_UI.tableHeadCell}>Assigned Collector</th>
                        <th className={APP_UI.tableHeadCell}>Previous Collector</th>
                        <th className={APP_UI.tableHeadCell}>Reason</th>
                        <th className={APP_UI.tableHeadCell}>Assigned By</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {collectorHistory.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-0">
                            <AppEmptyState
                              icon={UserCheck}
                              message="No collector assignment history recorded yet."
                            />
                          </td>
                        </tr>
                      ) : (
                        collectorHistory.map((item) => (
                          <tr key={item.id} className={APP_UI.tableBodyRow}>
                            <td className={APP_UI.tableCell}>
                              {formatDateTime(item.assignedAt)}
                            </td>
                            <td className={APP_UI.tableCellStrong}>
                              {item.collectorName} (@{item.collectorUsername})
                            </td>
                            <td className={APP_UI.tableCell}>
                              {item.previousCollectorName}
                            </td>
                            <td className={APP_UI.tableCellWrap}>
                              {item.reason}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {item.assignedByName}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {!isCustomerSelf && activeTab === 'activity' ? (
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <History
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Account Activity & Audit History
                    </h3>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Timestamp</th>
                        <th className={APP_UI.tableHeadCell}>Actor</th>
                        <th className={APP_UI.tableHeadCell}>Summary</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {auditLogs.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="p-0">
                            <AppEmptyState
                              icon={History}
                              message="No account activity recorded yet."
                            />
                          </td>
                        </tr>
                      ) : (
                        auditLogs.map((entry) => (
                          <tr key={entry.id} className={APP_UI.tableBodyRow}>
                            <td className={APP_UI.tableCell}>
                              {formatDateTime(entry.createdAt)}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {entry.actorName}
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
            ) : null}

            {isCustomerSelf && activeTab === 'security' ? (
              <CustomerSecurityPanel />
            ) : null}
          </>
        )}
      </div>

      {isCustomerSelf ? (
        <CustomerSelfEditModal
          key={`self-edit-${customer?.id || 'none'}-${editModalSeq.seq}`}
          isOpen={editModalSeq.open}
          customer={customer}
          onClose={() =>
            setEditModalSeq((prev) => ({ ...prev, open: false }))
          }
          onSave={handleSaveSelfEdit}
        />
      ) : null}

      {!isCustomerSelf ? (
        <>
          <CustomerFormModal
            key={`profile-edit-${customer?.id || 'none'}-${editModalSeq.seq}`}
            isOpen={editModalSeq.open}
            mode="edit"
            initialCustomer={customer}
            documentTypes={documentTypes}
            collectors={collectors}
            canAssignCollector={Boolean(actorPermissions.canAssignCollector)}
            actorPermissions={actorPermissions}
            onClose={() =>
              setEditModalSeq((prev) => ({ ...prev, open: false }))
            }
            onSave={handleSaveEdit}
            onKycUpdated={(fresh) => setProfileData(fresh)}
            onCredentialsUpdated={(updatedCustomer) =>
              setProfileData((prev) =>
                prev ? { ...prev, customer: updatedCustomer } : prev,
              )
            }
          />

          <KycUploadModal
            key={`kyc-upload-${uploadModalSeq.seq}`}
            isOpen={uploadModalSeq.open}
            documentTypes={documentTypes}
            onClose={() =>
              setUploadModalSeq((prev) => ({ ...prev, open: false }))
            }
            onUpload={handleUploadKyc}
          />

          <KycRejectModal
            key={`kyc-reject-${rejectModal.doc?.id || 'none'}-${rejectModal.seq}`}
            isOpen={rejectModal.open}
            documentItem={rejectModal.doc}
            onClose={() => setRejectModal((prev) => ({ ...prev, open: false }))}
            onReject={handleRejectKyc}
          />

          <CollectorAssignModal
            key={`collector-assign-${customer?.id || 'none'}-${assignModalSeq.seq}`}
            isOpen={assignModalSeq.open}
            customer={customer}
            collectors={collectors}
            onClose={() =>
              setAssignModalSeq((prev) => ({ ...prev, open: false }))
            }
            onAssign={handleAssignCollector}
          />
        </>
      ) : null}

      <AadhaarKycModal
        key={`aadhaar-kyc-${aadhaarModalSeq.seq}`}
        isOpen={aadhaarModalSeq.open}
        customerName={customer?.fullName}
        onClose={() =>
          setAadhaarModalSeq((prev) => ({ ...prev, open: false }))
        }
        onSubmit={handleSubmitAadhaarKyc}
      />

      <DocumentPreviewDialog preview={previewDoc} onClose={closePreview} />
    </AdminLayout>
  )
}
