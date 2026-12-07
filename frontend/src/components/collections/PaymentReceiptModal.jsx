import { Printer } from 'lucide-react'
import { formatLoanDate, INR_FORMATTER } from '../../utils/loanFormat'
import ModalShell from '../ui/ModalShell'

export default function PaymentReceiptModal({ receipt, onClose }) {
  if (!receipt) return null

  return (
    <ModalShell
      isOpen={Boolean(receipt)}
      title="Payment Receipt"
      size="md"
      headerClassName="print:hidden"
      closeLabel="Close receipt modal"
      onClose={onClose}
      headerActions={
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111111] px-3 text-xs font-medium text-white hover:bg-[#262626]"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print Receipt
        </button>
      }
    >

      <div id="printable-payment-receipt" className="p-6">
        <div className="rounded-xl border border-[#111111] bg-white p-6">
          <div className="flex items-start justify-between border-b border-[#E5E7EB] pb-4">
            <div>
              <p className="text-base font-semibold text-[#111111]">
                {receipt.companyName || 'Loan Pro Management'}
              </p>
              <p className="mt-0.5 text-xs uppercase tracking-wider text-[#6B7280]">
                Payment Receipt
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] uppercase tracking-wider text-[#6B7280]">
                Receipt Number
              </p>
              <p className="mt-0.5 font-mono text-sm font-semibold text-[#111111]">
                {receipt.receiptNumber}
              </p>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-[#6B7280]">Customer Name</dt>
              <dd className="mt-0.5 font-medium text-[#111111]">
                {receipt.customerName}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">Customer Mobile</dt>
              <dd className="mt-0.5 font-mono font-medium text-[#111111]">
                {receipt.customerMobile}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">Loan ID</dt>
              <dd className="mt-0.5 font-mono font-medium text-[#111111]">
                {receipt.loanCode}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">Installment Number</dt>
              <dd className="mt-0.5 font-medium text-[#111111]">
                #{receipt.installmentNumber}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">Payment Date</dt>
              <dd className="mt-0.5 font-medium text-[#111111]">
                {formatLoanDate(receipt.paymentDate)}
              </dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">Payment Method</dt>
              <dd className="mt-0.5 font-medium text-[#111111]">
                {receipt.paymentMethod}
              </dd>
            </div>
            {receipt.transactionReference ? (
              <div className="sm:col-span-2">
                <dt className="text-[#6B7280]">Transaction Reference</dt>
                <dd className="mt-0.5 font-mono font-medium text-[#111111]">
                  {receipt.transactionReference}
                </dd>
              </div>
            ) : null}
          </dl>

          <div className="mt-5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#6B7280]">Payment Amount</span>
              <span className="text-base font-semibold tabular-nums text-[#111111]">
                {INR_FORMATTER.format(receipt.paymentAmount)}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-[#E5E7EB] pt-2 text-xs">
              <span className="text-[#6B7280]">
                Remaining Installment Balance
              </span>
              <span className="font-medium tabular-nums text-[#111111]">
                {INR_FORMATTER.format(receipt.remainingInstallmentBalance)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-xs">
              <span className="text-[#6B7280]">Remaining Loan Balance</span>
              <span className="font-medium tabular-nums text-[#111111]">
                {INR_FORMATTER.format(receipt.remainingLoanBalance)}
              </span>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between text-[11px] text-[#6B7280]">
            <span>Recorded By: {receipt.recordedByName}</span>
            <span>Authorized Receipt</span>
          </div>
        </div>
      </div>
    </ModalShell>
  )
}
