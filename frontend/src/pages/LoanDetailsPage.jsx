import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Ban,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileCheck,
  History,
  Landmark,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import CollectPaymentModal from '../components/collections/CollectPaymentModal'
import PaymentReceiptModal from '../components/collections/PaymentReceiptModal'
import {
  AddCollateralModal,
  AuthorizedCorrectionModal,
  DisburseLoanModal,
  FilePreviewModal,
  ManageCollectorModal,
  ReasonActionModal,
} from '../components/loans/LoanActionModals'
import LoanFormModal from '../components/loans/LoanFormModal'
import { AppEmptyState, AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuth } from '../hooks/useAuth'
import { extractApiError } from '../services/api'
import { recordCollectionPayment } from '../services/collectionService'
import {
  activateLoan,
  addLoanCollateral,
  applyLoanCorrection,
  approveLoan,
  assignLoanCollector,
  cancelLoan,
  disburseLoan,
  downloadLoanStatementPdf,
  fetchCollateralFileBlob,
  fetchDisbursementProofBlob,
  getLoanDetails,
  getLoanMeta,
  moveLoanToDisbursementPending,
  rejectLoan,
  submitLoan,
  updateLoanDraft,
  verifyLoanCollateral,
} from '../services/loanService'
import {
  canManageLoanCollector,
  formatLoanDate,
  formatLoanDateTime,
  getCurrencySymbol,
  getLoanStatusBadgeClass,
  getScheduleStatusBadgeClass,
  INR_FORMATTER,
  mergeLoanDetailState,
} from '../utils/loanFormat'
import { getPortalBasePath, hasUserPermission } from '../utils/portalPaths'

function DetailItem({ label, value }) {
  return (
    <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
      <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
        {label}
      </dt>
      <dd className="mt-1 text-sm font-medium text-[#111111]">
        {value !== undefined && value !== null && value !== '' ? (
          value
        ) : (
          <span className="text-[#9CA3AF]">—</span>
        )}
      </dd>
    </div>
  )
}

export default function LoanDetailsPage() {
  const { loanId } = useParams()
  const { user } = useAuth()
  const basePath = getPortalBasePath(user?.role)

  const [detail, setDetail] = useState(null)
  const [metadata, setMetadata] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [actionBanner, setActionBanner] = useState(null)
  const [busyAction, setBusyAction] = useState(false)

  const [revealedGuarantorIds, setRevealedGuarantorIds] = useState({})
  const [previewDoc, setPreviewDoc] = useState(null)

  const [editSeq, setEditSeq] = useState({ open: false, seq: 0 })
  const [rejectSeq, setRejectSeq] = useState({ open: false, seq: 0 })
  const [cancelSeq, setCancelSeq] = useState({ open: false, seq: 0 })
  const [disburseSeq, setDisburseSeq] = useState({ open: false, seq: 0 })
  const [collateralSeq, setCollateralSeq] = useState({ open: false, seq: 0 })
  const [correctionSeq, setCorrectionSeq] = useState({ open: false, seq: 0 })
  const [manageCollectorSeq, setManageCollectorSeq] = useState({
    open: false,
    seq: 0,
  })
  const [collectSeq, setCollectSeq] = useState({ open: false, row: null, seq: 0 })
  const [paymentReceipt, setPaymentReceipt] = useState(null)

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    Promise.all([
      getLoanDetails(loanId, controller.signal),
      getLoanMeta(controller.signal),
    ])
      .then(([loanData, metaData]) => {
        if (!active) return
        setDetail(loanData)
        setMetadata(metaData)
        setErrorMessage('')
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(
            extractApiError(error, 'Unable to load loan details.'),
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
  }, [loanId])

  useEffect(() => {
    return () => {
      if (previewDoc?.url) {
        URL.revokeObjectURL(previewDoc.url)
      }
    }
  }, [previewDoc])

  const loan = detail?.loan || null
  const schedule = detail?.schedule || []
  const guarantors = detail?.guarantors || []
  const collaterals = detail?.collaterals || []
  const disbursement = detail?.disbursement || null
  const approvalHistory = detail?.approvalHistory || []
  const auditLogs = detail?.auditLogs || []

  const isStaff = user?.role !== 'Customer'
  const canManageCollector = canManageLoanCollector(detail)
  const canCreateLoans = hasUserPermission(user, 'loans.create')
  const canEditLoans = hasUserPermission(user, 'loans.edit')
  const canCancelLoans = hasUserPermission(user, 'loans.toggle_status')
  const canRecordCollection =
    isStaff && hasUserPermission(user, 'collections.create')
  const isCreator = Boolean(
    loan && user && user.role !== 'Admin' && Number(loan.createdById) === Number(user.id)
  )

  const applyLoanDetailUpdate = (nextResponse) => {
    setDetail((prev) => mergeLoanDetailState(prev, nextResponse))
  }

  const runDirectAction = async (fn, successTitle) => {
    if (busyAction) return
    setBusyAction(true)
    setErrorMessage('')
    try {
      const response = await fn()
      applyLoanDetailUpdate(response)
      setActionBanner({
        tone: 'info',
        title: successTitle,
        message: response.message || successTitle,
      })
    } catch (error) {
      setErrorMessage(extractApiError(error, 'Loan workflow action failed.'))
    } finally {
      setBusyAction(false)
    }
  }

  const handleOpenCollateralPreview = async (col) => {
    try {
      const blob = await fetchCollateralFileBlob(loan.id, col.id)
      const url = URL.createObjectURL(blob)
      setPreviewDoc({
        url,
        title: `Collateral Document — ${col.securityType}`,
        fileName: col.documentName || 'collateral-document',
        mimeType: col.mimeType,
      })
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Unable to load collateral document.'),
      )
    }
  }

  const handleOpenDisbursementProof = async () => {
    try {
      const blob = await fetchDisbursementProofBlob(loan.id)
      const url = URL.createObjectURL(blob)
      setPreviewDoc({
        url,
        title: `Disbursement Proof — ${loan.loanCode}`,
        fileName: disbursement?.proofFileName || 'disbursement-proof',
        mimeType: disbursement?.proofMimeType,
      })
    } catch (error) {
      setErrorMessage(
        extractApiError(error, 'Unable to load disbursement proof.'),
      )
    }
  }

  const closePreview = () => {
    if (previewDoc?.url) URL.revokeObjectURL(previewDoc.url)
    setPreviewDoc(null)
  }

  return (
    <AdminLayout title={loan ? loan.loanCode : 'Loan Details'}>
      <div className={APP_UI.pageContainer}>
        <div>
          <Link
            to={`${basePath}/loans`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#111111]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Loans
          </Link>
        </div>

        {errorMessage ? (
          <StatusBanner
            tone="error"
            title="Loan operation notice"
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
            <AppLoadingState message="Loading loan details..." />
          </section>
        ) : !loan ? (
          <section className={APP_UI.sectionCard}>
            <AppEmptyState message="Loan record could not be found." />
          </section>
        ) : (
          <>
            {/* Loan Summary & Workflow Action Header */}
            <section className={APP_UI.detailSectionCard}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#111111]">
                      {loan.loanCode}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${getLoanStatusBadgeClass(
                        loan.status,
                      )}`}
                    >
                      {loan.status}
                    </span>
                    <span className="rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-xs font-medium text-[#4B5563]">
                      {loan.loanTypeName}
                    </span>
                    {loan.termsLockedAt ? (
                      <span className="rounded-full border border-[#E5E7EB] bg-[#FAFAFA] px-2.5 py-0.5 text-[11px] font-medium text-[#4B5563]">
                        Terms Locked
                      </span>
                    ) : null}
                  </div>

                  <h2 className="mt-2.5 text-xl font-semibold text-[#111111]">
                    {loan.customerName}{' '}
                    <span className="text-sm font-normal text-[#6B7280]">
                      ({loan.customerCode})
                    </span>
                  </h2>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    Principal:{' '}
                    <strong className="text-[#111111]">
                      {INR_FORMATTER.format(loan.principalAmount)}
                    </strong>{' '}
                    &middot; Total Payable:{' '}
                    <strong className="text-[#111111]">
                      {INR_FORMATTER.format(loan.totalPayable)}
                    </strong>{' '}
                    &middot; Created by {loan.createdByName} on{' '}
                    {formatLoanDateTime(loan.createdAt)}
                  </p>

                  {loan.status === 'Rejected' && loan.rejectionReason ? (
                    <p className="mt-2 text-xs text-[#111111]">
                      <strong>Rejection Reason:</strong> {loan.rejectionReason}
                    </p>
                  ) : null}
                  {loan.status === 'Cancelled' && loan.cancellationReason ? (
                    <p className="mt-2 text-xs text-[#111111]">
                      <strong>Cancellation Reason:</strong>{' '}
                      {loan.cancellationReason}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setBusyAction(true)
                      try {
                        await downloadLoanStatementPdf(loan.id, loan.loanCode)
                      } catch (err) {
                        setActionBanner({
                          tone: 'error',
                          title: 'Statement Download Failed',
                          message: extractApiError(err, 'Unable to download loan statement PDF.'),
                        })
                      } finally {
                        setBusyAction(false)
                      }
                    }}
                    disabled={busyAction}
                    className={APP_UI.btnSecondary}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download Statement (PDF)
                  </button>

                {isStaff ? (
                  <>
                    {loan.status === 'Draft' ? (
                      <>
                        {canEditLoans ? (
                          <button
                            type="button"
                            onClick={() =>
                              setEditSeq((p) => ({ open: true, seq: p.seq + 1 }))
                            }
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            Edit Draft
                          </button>
                        ) : null}
                        {canCreateLoans ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              runDirectAction(
                                () => submitLoan(loan.id),
                                'Submitted for approval',
                              )
                            }
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 text-xs font-medium text-white hover:bg-[#262626] disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            Submit for Approval
                          </button>
                        ) : null}
                      </>
                    ) : null}

                    {loan.status === 'Pending Approval' && canEditLoans ? (
                      <>
                        <button
                          type="button"
                          disabled={busyAction || isCreator}
                          title={
                            isCreator
                              ? 'Loan creator cannot approve their own loan'
                              : 'Approve loan application'
                          }
                          onClick={() =>
                            runDirectAction(
                              () => approveLoan(loan.id),
                              'Loan approved',
                            )
                          }
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 text-xs font-medium text-white hover:bg-[#262626] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <CheckCircle2
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          {isCreator
                            ? 'Approve (Other Approver Required)'
                            : 'Approve Loan'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            setRejectSeq((p) => ({ open: true, seq: p.seq + 1 }))
                          }
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#111111] bg-white px-3.5 text-xs font-medium text-[#111111] hover:bg-[#F3F4F6]"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Reject
                        </button>
                      </>
                    ) : null}

                    {loan.status === 'Approved' && canEditLoans ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          runDirectAction(
                            () => moveLoanToDisbursementPending(loan.id),
                            'Queued for disbursement',
                          )
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 text-xs font-medium text-white hover:bg-[#262626]"
                      >
                        <Landmark
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        Move to Disbursement Pending
                      </button>
                    ) : null}

                    {loan.status === 'Disbursement Pending' && canEditLoans ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          setDisburseSeq((p) => ({ open: true, seq: p.seq + 1 }))
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 text-xs font-medium text-white hover:bg-[#262626]"
                      >
                        <Landmark
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        Record Disbursement
                      </button>
                    ) : null}

                    {loan.status === 'Disbursed' && canEditLoans ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          runDirectAction(
                            () => activateLoan(loan.id),
                            'Loan activated',
                          )
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 text-xs font-medium text-white hover:bg-[#262626]"
                      >
                        <ShieldCheck
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        Activate Loan
                      </button>
                    ) : null}

                    {canCancelLoans &&
                    [
                      'Draft',
                      'Pending Approval',
                      'Approved',
                      'Disbursement Pending',
                    ].includes(loan.status) ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          setCancelSeq((p) => ({ open: true, seq: p.seq + 1 }))
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#4B5563] hover:border-[#111111] hover:text-[#111111]"
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        Cancel Loan
                      </button>
                    ) : null}

                    {canManageCollector ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          setManageCollectorSeq((p) => ({
                            open: true,
                            seq: p.seq + 1,
                          }))
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
                      >
                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Manage Collector
                      </button>
                    ) : null}

                    {user?.role === 'Admin' &&
                    loan.termsLockedAt &&
                    !['Rejected', 'Cancelled', 'Closed'].includes(loan.status) ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCorrectionSeq((p) => ({
                            open: true,
                            seq: p.seq + 1,
                          }))
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111111] hover:border-[#111111]"
                      >
                        <SlidersHorizontal
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        Authorized Correction
                      </button>
                    ) : null}
                  </>
                ) : null}
                </div>
              </div>
            </section>

            {/* 1. Customer Information */}
            <section className={APP_UI.detailSectionCard}>
              <div className={APP_UI.detailSectionHeader}>
                <div className="flex items-center gap-2">
                  <UserCheck
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Customer Information
                  </h3>
                </div>
                {isStaff ? (
                  <Link
                    to={`${basePath}/customers/${loan.customerId}`}
                    className="text-xs font-medium text-[#111111] underline"
                  >
                    View Customer Profile
                  </Link>
                ) : null}
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <DetailItem label="Customer ID" value={loan.customerCode} />
                <DetailItem label="Customer Name" value={loan.customerName} />
                <DetailItem
                  label="Mobile Number"
                  value={loan.customerMobile}
                />
                <DetailItem
                  label="KYC Status"
                  value={loan.customerKycStatus}
                />
                <DetailItem
                  label="Assigned Collector"
                  value={loan.assignedCollectorName || 'Unassigned'}
                />
              </dl>
            </section>

            {/* 2. Loan Information & 3. Interest Details */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <div className="flex items-center gap-2">
                    <Wallet
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Loan Information
                    </h3>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <DetailItem label="Loan Type" value={loan.loanTypeName} />
                  <DetailItem
                    label="Principal Amount"
                    value={INR_FORMATTER.format(loan.principalAmount)}
                  />
                  <DetailItem
                    label="Total Payable"
                    value={INR_FORMATTER.format(loan.totalPayable)}
                  />
                  <DetailItem
                    label="Pending Amount"
                    value={INR_FORMATTER.format(loan.pendingAmount)}
                  />
                  <DetailItem
                    label="Total Paid"
                    value={INR_FORMATTER.format(loan.totalPaid)}
                  />
                  <DetailItem
                    label="Processing Fee"
                    value={`${INR_FORMATTER.format(loan.processingFeeAmount)} (${loan.processingFeeType === 'flat' ? getCurrencySymbol() : '%'}${loan.processingFeeRate})`}
                  />
                  <DetailItem
                    label="Loan Start Date"
                    value={formatLoanDate(loan.loanStartDate)}
                  />
                  <DetailItem
                    label="Maturity Date"
                    value={formatLoanDate(loan.maturityDate)}
                  />
                </dl>
              </section>

              <section className={APP_UI.detailSectionCard}>
                <div className={APP_UI.detailSectionHeader}>
                  <div className="flex items-center gap-2">
                    <Calendar
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Interest Details
                    </h3>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <DetailItem
                    label="Interest Type"
                    value={loan.interestType}
                  />
                  <DetailItem
                    label="Interest Rate"
                    value={`${loan.interestRate}% (${loan.interestRatePeriod})`}
                  />
                  <DetailItem
                    label="Repayment Frequency"
                    value={loan.repaymentFrequencyName}
                  />
                  <DetailItem
                    label="Loan Tenure / Installments"
                    value={`${loan.loanTenure} / ${loan.numberOfInstallments} installment(s)`}
                  />
                  <DetailItem
                    label="Installment Amount"
                    value={INR_FORMATTER.format(loan.installmentAmount)}
                  />
                  <DetailItem
                    label="Total Interest"
                    value={INR_FORMATTER.format(loan.totalInterest)}
                  />
                  <DetailItem
                    label="First Repayment Date"
                    value={formatLoanDate(loan.firstRepaymentDate)}
                  />
                  <DetailItem
                    label="Late Fee Policy"
                    value={
                      loan.lateFeeType === 'none'
                        ? 'None'
                        : `${loan.lateFeeType === 'flat' ? '₹' : ''}${loan.lateFeeValue}${loan.lateFeeType === 'percentage' ? '%' : ''}`
                    }
                  />
                </dl>
              </section>
            </div>

            {/* 4. Repayment Schedule */}
            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Repayment Schedule ({schedule.length} Installment
                  {schedule.length === 1 ? '' : 's'})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>
                        Installment Number
                      </th>
                      <th className={APP_UI.tableHeadCell}>Due Date</th>
                      <th className={APP_UI.tableHeadCellRight}>
                        Principal Due
                      </th>
                      <th className={APP_UI.tableHeadCellRight}>
                        Interest Due
                      </th>
                      <th className={APP_UI.tableHeadCellRight}>Total Due</th>
                      <th className={APP_UI.tableHeadCellRight}>
                        Amount Paid
                      </th>
                      <th className={APP_UI.tableHeadCellRight}>
                        Remaining Amount
                      </th>
                      <th className={APP_UI.tableHeadCell}>Status</th>
                      {canRecordCollection && loan.status === 'Active' ? (
                        <th className={APP_UI.tableHeadCellRight}>Actions</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] text-xs tabular-nums">
                    {schedule.map((row) => (
                      <tr key={row.id} className={APP_UI.tableBodyRow}>
                        <td className={APP_UI.tableCellStrong}>
                          #{row.installmentNumber}
                        </td>
                        <td className={APP_UI.tableCell}>
                          {formatLoanDate(row.dueDate)}
                        </td>
                        <td className="truncate px-4 py-3 text-right text-[#111111]">
                          {INR_FORMATTER.format(row.principalDue)}
                        </td>
                        <td className="truncate px-4 py-3 text-right text-[#111111]">
                          {INR_FORMATTER.format(row.interestDue)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(row.totalDue)}
                        </td>
                        <td className="truncate px-4 py-3 text-right text-[#4B5563]">
                          {INR_FORMATTER.format(row.amountPaid)}
                        </td>
                        <td className={APP_UI.tableCellAmount}>
                          {INR_FORMATTER.format(row.remainingAmount)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex max-w-full truncate items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getScheduleStatusBadgeClass(
                              row.status,
                            )}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        {canRecordCollection && loan.status === 'Active' ? (
                          <td className={APP_UI.tableCellActions}>
                            {row.remainingAmount > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setCollectSeq((p) => ({
                                    open: true,
                                    row,
                                    seq: p.seq + 1,
                                  }))
                                }
                                className={APP_UI.rowBtnPrimary}
                              >
                                Collect Payment
                              </button>
                            ) : (
                              <span className="text-xs text-[#6B7280]">
                                —
                              </span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 5. Guarantor Details & 6. Collateral / Security */}
            <section className={APP_UI.detailSectionCard}>
              <div className={APP_UI.detailSectionHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Guarantor Details
                </h3>
              </div>

              {guarantors.length === 0 ? (
                <p className="mt-4 text-xs text-[#6B7280]">
                  No guarantor recorded for this loan.
                </p>
              ) : (
                <div className="mt-4 flex flex-col gap-4">
                  {guarantors.map((g) => (
                    <dl
                      key={g.id}
                      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
                    >
                      <DetailItem label="Full Name" value={g.fullName} />
                      <DetailItem label="Mobile Number" value={g.mobileNumber} />
                      <DetailItem label="Relationship" value={g.relationship} />
                      <DetailItem label="Address" value={g.address} />
                      <DetailItem
                        label="ID Document"
                        value={g.idDocumentTypeName}
                      />
                      <DetailItem
                        label="ID Number"
                        value={
                          g.idNumberMasked ? (
                            <span className="inline-flex items-center gap-2 font-mono">
                              {revealedGuarantorIds[g.id] && g.idNumberDecrypted
                                ? g.idNumberDecrypted
                                : g.idNumberMasked}
                              {user?.role === 'Admin' && g.idNumberDecrypted ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedGuarantorIds((prev) => ({
                                      ...prev,
                                      [g.id]: !prev[g.id],
                                    }))
                                  }
                                  className="text-xs font-sans underline"
                                >
                                  {revealedGuarantorIds[g.id] ? 'Hide' : 'Show'}
                                </button>
                              ) : null}
                            </span>
                          ) : (
                            ''
                          )
                        }
                      />
                    </dl>
                  ))}
                </div>
              )}
            </section>

            <section className={APP_UI.sectionCard}>
              <div className={APP_UI.sectionCardHeader}>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Collateral / Security ({collaterals.length})
                </h3>
                {canCreateLoans ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCollateralSeq((p) => ({ open: true, seq: p.seq + 1 }))
                    }
                    className={APP_UI.rowBtn}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Security
                  </button>
                ) : null}
              </div>

              <div className="overflow-x-auto">
                <table className={APP_UI.table}>
                  <thead>
                    <tr className={APP_UI.tableHeadRow}>
                      <th className={APP_UI.tableHeadCell}>Security Type</th>
                      <th className={APP_UI.tableHeadCellRight}>
                        Estimated Value
                      </th>
                      <th className={APP_UI.tableHeadCell}>Document / Photo</th>
                      <th className={APP_UI.tableHeadCell}>
                        Verification Status
                      </th>
                      {canEditLoans ? (
                        <th className={APP_UI.tableHeadCellRight}>Actions</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className={APP_UI.tableBody}>
                    {collaterals.length === 0 ? (
                      <tr>
                        <td colSpan={canEditLoans ? 5 : 4} className="p-0">
                          <AppEmptyState
                            icon={ShieldCheck}
                            message="No collateral records attached to this loan."
                          />
                        </td>
                      </tr>
                    ) : (
                      collaterals.map((col) => (
                        <tr key={col.id} className={APP_UI.tableBodyRow}>
                          <td className={APP_UI.tableCellStrong}>
                            {col.securityType}
                          </td>
                          <td className={APP_UI.tableCellAmount}>
                            {INR_FORMATTER.format(col.estimatedValue)}
                          </td>
                          <td className={APP_UI.tableCell}>
                            {col.hasDocument ? (
                              <button
                                type="button"
                                onClick={() => handleOpenCollateralPreview(col)}
                                className="inline-flex items-center gap-1 font-medium text-[#111111] underline"
                              >
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                {col.documentName}
                              </button>
                            ) : (
                              <span className="text-[#9CA3AF]">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex max-w-full truncate items-center rounded-full border border-[#E5E7EB] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#111111]">
                              {col.verificationStatus}
                            </span>
                          </td>
                          {canEditLoans ? (
                            <td className={APP_UI.tableCellActions}>
                              {col.verificationStatus !== 'Verified' ? (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() =>
                                    runDirectAction(
                                      () =>
                                        verifyLoanCollateral(
                                          loan.id,
                                          col.id,
                                          'Verified',
                                        ),
                                      'Collateral verified',
                                    )
                                  }
                                  className="inline-flex h-7 items-center rounded border border-[#111111] px-2.5 text-[11px] font-medium text-[#111111] hover:bg-[#F3F4F6]"
                                >
                                  Verify
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#6B7280]">
                                  Verified
                                </span>
                              )}
                            </td>
                          ) : null}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 7. Disbursement Details */}
            <section className={APP_UI.detailSectionCard}>
              <div className={APP_UI.detailSectionHeader}>
                <div className="flex items-center gap-2">
                  <Landmark
                    className="h-4 w-4 text-[#111111]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Disbursement Details
                  </h3>
                </div>
                {disbursement?.hasProof ? (
                  <button
                    type="button"
                    onClick={handleOpenDisbursementProof}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] underline"
                  >
                    <FileCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    View Supporting Proof
                  </button>
                ) : null}
              </div>

              {!disbursement ? (
                <p className="mt-4 text-xs text-[#6B7280]">
                  Loan has not been disbursed yet.
                  {loan.preferredDisbursementMethodName
                    ? ` Preferred channel: ${loan.preferredDisbursementMethodName}.`
                    : ''}
                </p>
              ) : (
                <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <DetailItem
                    label="Disbursement Method"
                    value={disbursement.paymentMethodName}
                  />
                  <DetailItem
                    label="Transaction Reference"
                    value={disbursement.transactionReference || 'Cash Voucher'}
                  />
                  <DetailItem
                    label="Disbursement Date"
                    value={formatLoanDate(disbursement.disbursementDate)}
                  />
                  <DetailItem
                    label="Disbursed By"
                    value={disbursement.disbursedByName}
                  />
                  <DetailItem
                    label="Gross Amount"
                    value={INR_FORMATTER.format(disbursement.disbursedAmount)}
                  />
                  <DetailItem
                    label="Processing Fee Deducted"
                    value={INR_FORMATTER.format(
                      disbursement.processingFeeDeducted,
                    )}
                  />
                  <DetailItem
                    label="Net Disbursed Amount"
                    value={INR_FORMATTER.format(disbursement.netDisbursedAmount)}
                  />
                </dl>
              )}
            </section>

            {/* 8. Approval History & 9. Loan Activity History */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <CheckCircle2
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Approval &amp; Status History
                    </h3>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Date</th>
                        <th className={APP_UI.tableHeadCell}>Transition</th>
                        <th className={APP_UI.tableHeadCell}>Actor</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {approvalHistory.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="p-0">
                            <AppEmptyState
                              icon={CheckCircle2}
                              message="No approval history recorded yet."
                            />
                          </td>
                        </tr>
                      ) : (
                        approvalHistory.map((item) => (
                          <tr key={item.id} className={APP_UI.tableBodyRow}>
                            <td className={APP_UI.tableCell}>
                              {formatLoanDateTime(item.createdAt)}
                            </td>
                            <td className="break-words px-4 py-3 text-[#111111]">
                              <span className="font-medium">
                                {item.previousStatus
                                  ? `${item.previousStatus} → ${item.nextStatus}`
                                  : item.nextStatus}
                              </span>
                              <p className="text-[11px] text-[#6B7280]">
                                {item.summary}
                              </p>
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

              <section className={APP_UI.sectionCard}>
                <div className={APP_UI.sectionCardHeader}>
                  <div className="flex items-center gap-2">
                    <History
                      className="h-4 w-4 text-[#111111]"
                      aria-hidden="true"
                    />
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Loan Activity History
                    </h3>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className={APP_UI.table}>
                    <thead>
                      <tr className={APP_UI.tableHeadRow}>
                        <th className={APP_UI.tableHeadCell}>Date</th>
                        <th className={APP_UI.tableHeadCell}>Activity</th>
                        <th className={APP_UI.tableHeadCell}>Performed By</th>
                      </tr>
                    </thead>
                    <tbody className={APP_UI.tableBody}>
                      {auditLogs.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="p-0">
                            <AppEmptyState
                              icon={History}
                              message="No loan activity recorded yet."
                            />
                          </td>
                        </tr>
                      ) : (
                        auditLogs.map((log) => (
                          <tr key={log.id} className={APP_UI.tableBodyRow}>
                            <td className={APP_UI.tableCell}>
                              {formatLoanDateTime(log.createdAt)}
                            </td>
                            <td className="break-words px-4 py-3 text-[#111111]">
                              {log.summary}
                            </td>
                            <td className={APP_UI.tableCell}>
                              {log.actorName}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </>
        )}
      </div>

      {editSeq.open && detail && metadata ? (
        <LoanFormModal
          key={editSeq.seq}
          isOpen
          mode="edit"
          existingLoan={detail}
          metadata={metadata}
          onClose={() => setEditSeq((p) => ({ ...p, open: false }))}
          onSave={async (payload) => {
            const response = await updateLoanDraft(loan.id, payload)
            applyLoanDetailUpdate(response)
            setEditSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Draft updated',
              message: response.message,
            })
          }}
        />
      ) : null}

      {rejectSeq.open && loan ? (
        <ReasonActionModal
          key={rejectSeq.seq}
          isOpen
          title={`Reject Loan ${loan.loanCode}`}
          fieldLabel="Rejection Reason"
          submitLabel="Confirm Rejection"
          onClose={() => setRejectSeq((p) => ({ ...p, open: false }))}
          onConfirm={async (reason) => {
            const response = await rejectLoan(loan.id, reason)
            applyLoanDetailUpdate(response)
            setRejectSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Loan rejected',
              message: response.message,
            })
          }}
        />
      ) : null}

      {cancelSeq.open && loan ? (
        <ReasonActionModal
          key={cancelSeq.seq}
          isOpen
          title={`Cancel Loan ${loan.loanCode}`}
          fieldLabel="Cancellation Reason"
          submitLabel="Confirm Cancellation"
          onClose={() => setCancelSeq((p) => ({ ...p, open: false }))}
          onConfirm={async (reason) => {
            const response = await cancelLoan(loan.id, reason)
            applyLoanDetailUpdate(response)
            setCancelSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Loan cancelled',
              message: response.message,
            })
          }}
        />
      ) : null}

      {disburseSeq.open && loan ? (
        <DisburseLoanModal
          key={disburseSeq.seq}
          isOpen
          loan={loan}
          paymentMethods={metadata?.paymentMethods || []}
          onClose={() => setDisburseSeq((p) => ({ ...p, open: false }))}
          onConfirm={async (payload) => {
            const response = await disburseLoan(loan.id, payload)
            applyLoanDetailUpdate(response)
            setDisburseSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Loan disbursed',
              message: response.message,
            })
          }}
        />
      ) : null}

      {collateralSeq.open && loan ? (
        <AddCollateralModal
          key={collateralSeq.seq}
          isOpen
          onClose={() => setCollateralSeq((p) => ({ ...p, open: false }))}
          onConfirm={async (payload) => {
            const response = await addLoanCollateral(loan.id, payload)
            applyLoanDetailUpdate(response)
            setCollateralSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Collateral added',
              message: response.message,
            })
          }}
        />
      ) : null}

      {manageCollectorSeq.open && loan ? (
        <ManageCollectorModal
          key={manageCollectorSeq.seq}
          isOpen
          loan={loan}
          collectors={metadata?.collectors || []}
          onClose={() =>
            setManageCollectorSeq((p) => ({ ...p, open: false }))
          }
          onConfirm={async (payload) => {
            const response = await assignLoanCollector(loan.id, payload)
            applyLoanDetailUpdate(response)
            setManageCollectorSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Collector Updated',
              message: response.message,
            })
          }}
        />
      ) : null}

      {correctionSeq.open && loan ? (
        <AuthorizedCorrectionModal
          key={correctionSeq.seq}
          isOpen
          loan={loan}
          collectors={metadata?.collectors || []}
          onClose={() => setCorrectionSeq((p) => ({ ...p, open: false }))}
          onConfirm={async (payload) => {
            const response = await applyLoanCorrection(loan.id, payload)
            applyLoanDetailUpdate(response)
            setCorrectionSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Authorized correction applied',
              message: response.message,
            })
          }}
        />
      ) : null}

      <FilePreviewModal preview={previewDoc} onClose={closePreview} />

      {collectSeq.open && collectSeq.row && loan ? (
        <CollectPaymentModal
          key={collectSeq.seq}
          isOpen
          installment={{
            scheduleId: collectSeq.row.id,
            customerName: loan.customerName,
            loanCode: loan.loanCode,
            installmentNumber: collectSeq.row.installmentNumber,
            dueDate: collectSeq.row.dueDate,
            installmentAmount: collectSeq.row.totalDue,
            paidAmount: collectSeq.row.amountPaid,
            balanceAmount: collectSeq.row.remainingAmount,
          }}
          paymentMethods={metadata?.paymentMethods || []}
          onClose={() => setCollectSeq((p) => ({ ...p, open: false }))}
          onSubmitPayment={recordCollectionPayment}
          onSuccess={async (response) => {
            setCollectSeq((p) => ({ ...p, open: false }))
            setActionBanner({
              tone: 'info',
              title: 'Payment Recorded',
              message: response.message,
            })
            if (response.receipt) {
              setPaymentReceipt(response.receipt)
            }
            const fresh = await getLoanDetails(loanId)
            applyLoanDetailUpdate(fresh)
          }}
        />
      ) : null}

      <PaymentReceiptModal
        receipt={paymentReceipt}
        onClose={() => setPaymentReceipt(null)}
      />
    </AdminLayout>
  )
}
