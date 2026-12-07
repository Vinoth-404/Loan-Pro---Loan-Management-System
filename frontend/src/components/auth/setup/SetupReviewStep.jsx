import { ArrowLeft, CheckCircle2, Loader2, Pencil } from 'lucide-react'
import StatusBanner from '../../ui/StatusBanner'

function ReviewRow({ label, value }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="text-xs font-medium text-[#6B7280] shrink-0">{label}</dt>
      <dd className="text-sm font-medium text-[#111111] break-words sm:text-right">
        {value}
      </dd>
    </div>
  )
}

export default function SetupReviewStep({
  company,
  admin,
  logoFile,
  logoPreviewUrl,
  onEditCompany,
  onEditAdmin,
  onBack,
  onConfirm,
  isSubmitting,
  isDisabled,
}) {
  return (
    <div className="flex flex-col gap-4">
      <StatusBanner
        tone="info"
        title="Review configuration"
        message="Verify your finance company details and initial administrator profile before completing setup."
      />

      {/* Company Information Card */}
      <section
        aria-labelledby="review-company-heading"
        className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4"
      >
        <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2.5">
          <h2
            id="review-company-heading"
            className="text-xs font-semibold uppercase tracking-wider text-[#4B5563]"
          >
            Company Information
          </h2>
          <button
            type="button"
            onClick={onEditCompany}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:text-[#9CA3AF]"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Edit Company Details
          </button>
        </div>

        <dl className="divide-y divide-[#E5E7EB]">
          <ReviewRow label="Company Name" value={company.name} />
          {company.branchName ? (
            <ReviewRow label="Branch Name" value={company.branchName} />
          ) : null}
          <ReviewRow label="Mobile Number" value={company.mobile} />
          <ReviewRow label="Address" value={company.address} />
          {logoPreviewUrl && logoFile ? (
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-xs font-medium text-[#6B7280]">
                Company Logo
              </dt>
              <dd className="flex items-center gap-2.5">
                <span className="max-w-[160px] truncate text-xs text-[#4B5563]">
                  {logoFile.name}
                </span>
                <img
                  src={logoPreviewUrl}
                  alt="Company logo preview"
                  className="h-10 w-10 rounded-md border border-[#E5E7EB] bg-white object-contain p-1"
                />
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      {/* Admin Information Card (Password intentionally omitted) */}
      <section
        aria-labelledby="review-admin-heading"
        className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] p-4"
      >
        <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2.5">
          <h2
            id="review-admin-heading"
            className="text-xs font-semibold uppercase tracking-wider text-[#4B5563]"
          >
            Admin Information
          </h2>
          <button
            type="button"
            onClick={onEditAdmin}
            disabled={isSubmitting}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:text-[#9CA3AF]"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Edit Admin Details
          </button>
        </div>

        <dl className="divide-y divide-[#E5E7EB]">
          <ReviewRow label="Full Name" value={admin.fullName} />
          <ReviewRow label="Username" value={admin.username} />
          <ReviewRow label="Mobile Number" value={admin.mobile} />
        </dl>
      </section>

      <div className="mt-1 flex flex-col gap-3">
        <button
          type="button"
          onClick={onConfirm}
          disabled={isDisabled || isSubmitting}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:bg-[#6B7280]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Completing Setup...
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Confirm Setup
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:text-[#9CA3AF]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
      </div>
    </div>
  )
}
