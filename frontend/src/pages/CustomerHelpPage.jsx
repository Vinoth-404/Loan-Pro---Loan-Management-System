import { useMemo } from 'react'
import {
  Building2,
  FileWarning,
  HelpCircle,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  UserCheck,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import { AppLoadingState } from '../components/ui/DataStates'
import { APP_UI } from '../components/ui/layoutTokens'
import { useCustomerPortalBundle } from '../hooks/useCustomerPortalBundle'
import { useSettings } from '../hooks/useSettings'
import { extractCustomerCollectorContacts } from '../utils/customerPortalData'

export default function CustomerHelpPage() {
  const { preferences } = useSettings()
  const { bundle, isLoading, refresh } = useCustomerPortalBundle(
    'Unable to load customer support details.',
  )

  const collectorContacts = useMemo(
    () =>
      extractCustomerCollectorContacts(
        bundle?.profileData || null,
        bundle?.loanDetailsList || [],
      ),
    [bundle],
  )

  const customer = bundle?.profileData?.customer || null

  return (
    <AdminLayout title="Help & Support">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-[#111111]" aria-hidden="true" />
            <h2 className={APP_UI.pageTitle}>Help &amp; Support</h2>
          </div>

          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        {/* Company Contact Details from Configured Preferences */}
        <section className={APP_UI.detailSectionCard}>
          <div className={APP_UI.detailSectionHeader}>
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#111111]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#111111]">
                Company Support Contact
              </h3>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
              <dt className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                Company Name
              </dt>
              <dd className="mt-1 text-sm font-semibold text-[#111111]">
                {preferences.companyName || 'Not configured'}
              </dd>
            </div>

            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                Support Phone
              </dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-[#111111]">
                {preferences.companyMobileNumber || (
                  <span className="font-sans font-normal text-[#9CA3AF]">
                    Not configured
                  </span>
                )}
              </dd>
            </div>

            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                Company Email
              </dt>
              <dd className="mt-1 text-sm font-medium text-[#111111]">
                {preferences.companyEmail || (
                  <span className="text-[#9CA3AF]">Not configured</span>
                )}
              </dd>
            </div>

            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                Office Address
              </dt>
              <dd className="mt-1 text-sm font-medium text-[#111111]">
                {preferences.companyAddress || (
                  <span className="text-[#9CA3AF]">Not configured</span>
                )}
              </dd>
            </div>
          </dl>
        </section>

        {/* Assigned Collector Contact (only when supplied by customer-scoped APIs) */}
        <section className={APP_UI.detailSectionCard}>
          <div className={APP_UI.detailSectionHeader}>
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[#111111]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#111111]">
                Assigned Collector Contact
              </h3>
            </div>
          </div>

          {isLoading && !bundle ? (
            <AppLoadingState message="Checking assigned collector details..." />
          ) : collectorContacts.length === 0 ? (
            <p className="mt-4 text-xs text-[#4B5563]">
              No assigned collector contact is currently available on your loan
              or profile records. Please contact the company support desk above
              for assistance.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {collectorContacts.map((col, idx) => (
                <div
                  key={`${col.name}-${idx}`}
                  className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-3"
                >
                  <p className="text-sm font-semibold text-[#111111]">
                    {col.name}
                  </p>
                  {col.mobileNumber ? (
                    <p className="mt-1 font-mono text-xs text-[#111111]">
                      Phone: {col.mobileNumber}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-[#6B7280]">
                      Contact phone unavailable
                    </p>
                  )}
                  {col.loanCodes.length > 0 ? (
                    <p className="mt-1 text-[11px] text-[#6B7280]">
                      Loans: {col.loanCodes.join(', ')}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Reporting Payment Discrepancies */}
        <section className={APP_UI.detailSectionCard}>
          <div className={APP_UI.detailSectionHeader}>
            <div className="flex items-center gap-2">
              <FileWarning
                className="h-4 w-4 text-[#111111]"
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-[#111111]">
                How to Report an Incorrect Payment Record
              </h3>
            </div>
          </div>

          <ol className="mt-4 list-decimal space-y-2 pl-5 text-xs leading-relaxed text-[#4B5563]">
            <li>
              Open <strong className="text-[#111111]">Payments</strong> and
              locate the installment or payment receipt entry in question.
            </li>
            <li>
              Note your{' '}
              <strong className="text-[#111111]">
                Customer ID ({customer?.customerCode || 'CUST-...'})
              </strong>
              , <strong className="text-[#111111]">Loan ID</strong>,{' '}
              <strong className="text-[#111111]">Receipt Number</strong>,{' '}
              <strong className="text-[#111111]">Payment Date</strong>, and{' '}
              <strong className="text-[#111111]">Transaction Reference</strong>.
            </li>
            <li>
              Contact the company support desk using the configured support
              phone number, email address, or office address above with your
              supporting receipt or bank transaction proof so an authorized staff
              member can verify and reconcile your account.
            </li>
          </ol>
        </section>
      </div>
    </AdminLayout>
  )
}
