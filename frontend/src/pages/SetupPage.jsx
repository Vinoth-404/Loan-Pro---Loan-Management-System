import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react'
import AuthLayout from '../components/auth/AuthLayout'
import PasswordStrengthMeter from '../components/auth/forgot-password/PasswordStrengthMeter'
import LogoUploadField from '../components/auth/setup/LogoUploadField'
import SetupReviewStep from '../components/auth/setup/SetupReviewStep'
import FormField from '../components/ui/FormField'
import PasswordField from '../components/ui/PasswordField'
import StatusBanner from '../components/ui/StatusBanner'
import { useAuthForm } from '../hooks/useAuthForm'
import { extractApiError } from '../services/api'
import {
  fileToDataUrl,
  getSetupStatus,
  submitInitialSetup,
} from '../services/setupService'
import {
  evaluatePasswordStrength,
  validateCompanyAddress,
  validateCompanyName,
  validateConfirmPassword,
  validateFullName,
  validateIndianMobile,
  validateUsername,
} from '../utils/authValidation'

const SETUP_STEPS = [
  { step: 1, label: 'Company Details' },
  { step: 2, label: 'Admin Account' },
  { step: 3, label: 'Review & Confirm' },
]

const SETUP_VALIDATORS = {
  companyName: (value) => validateCompanyName(value),
  companyMobile: (value) => validateIndianMobile(value),
  companyAddress: (value) => validateCompanyAddress(value),
  adminFullName: (value) => validateFullName(value),
  adminUsername: (value) => validateUsername(value),
  adminMobile: (value) => validateIndianMobile(value),
  adminPassword: (value) => evaluatePasswordStrength(value).firstError,
  adminConfirmPassword: (value, allValues) =>
    validateConfirmPassword(
      allValues.adminPassword,
      value,
      'Confirm password'
    ),
}

export default function SetupPage() {
  // Stage: 1 = Company Details, 2 = Admin Account, 3 = Review & Confirm, 4 = Completed
  const [stage, setStage] = useState(1)
  const [isCheckingStatus, setIsCheckingStatus] = useState(true)
  const [statusCheckError, setStatusCheckError] = useState('')
  const [logoFile, setLogoFile] = useState(null)
  const [logoPreviewUrl, setLogoPreviewUrl] = useState('')
  const [logoError, setLogoError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [setupCompleted, setSetupCompleted] = useState(false)
  const [adminMissingWhileLocked, setAdminMissingWhileLocked] = useState(false)
  const [completedSummary, setCompletedSummary] = useState(null)
  const [submitError, setSubmitError] = useState('')

  const abortControllerRef = useRef(null)

  const {
    values,
    errors,
    registerRef,
    handleChange,
    handleBlur,
    validateAll,
  } = useAuthForm(
    {
      companyName: '',
      branchName: '',
      companyMobile: '',
      companyAddress: '',
      adminFullName: '',
      adminUsername: '',
      adminMobile: '',
      adminPassword: '',
      adminConfirmPassword: '',
    },
    SETUP_VALIDATORS
  )

  const passwordEval = evaluatePasswordStrength(values.adminPassword)

  // Check backend setup status on mount
  useEffect(() => {
    const controller = new AbortController()

    async function loadSetupStatus() {
      try {
        const status = await getSetupStatus(controller.signal)
        if (status.isInitialized || status.setupLocked) {
          setSetupCompleted(true)
          setAdminMissingWhileLocked(!status.hasAdmin)
          setCompletedSummary({
            companyName: status.company?.name || 'Configured Installation',
            adminUsername: status.hasAdmin
              ? 'Administrator'
              : 'Unavailable (Recovery Required)',
          })
          setStage(4)
        }
      } catch (error) {
        if (error.name !== 'CanceledError' && error.name !== 'AbortError') {
          setStatusCheckError(
            extractApiError(error, 'Unable to verify setup status with server.')
          )
        }
      } finally {
        setIsCheckingStatus(false)
      }
    }

    loadSetupStatus()
    return () => controller.abort()
  }, [])

  // Revoke previous logo object URL on replace or unmount
  useEffect(() => {
    return () => {
      if (logoPreviewUrl) {
        URL.revokeObjectURL(logoPreviewUrl)
      }
    }
  }, [logoPreviewUrl])

  // Abort pending setup submission on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [])

  const handleSelectLogo = (file) => {
    const nextUrl = URL.createObjectURL(file)
    setLogoFile(file)
    setLogoPreviewUrl(nextUrl)
  }

  const handleRemoveLogo = () => {
    setLogoFile(null)
    setLogoPreviewUrl('')
  }

  const handleCompanyNext = (event) => {
    event.preventDefault()
    const isValid = validateAll([
      'companyName',
      'companyMobile',
      'companyAddress',
    ])
    if (!isValid) return
    setLogoError('')
    setStage(2)
  }

  const handleAdminNext = (event) => {
    event.preventDefault()
    const isValid = validateAll([
      'adminFullName',
      'adminUsername',
      'adminMobile',
      'adminPassword',
      'adminConfirmPassword',
    ])
    if (!isValid) return
    setStage(3)
  }

  const handleConfirmSetup = async () => {
    if (isSubmitting || setupCompleted) return

    setSubmitError('')
    setIsSubmitting(true)
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const logoDataUrl = logoFile ? await fileToDataUrl(logoFile) : null

      const result = await submitInitialSetup(
        {
          company: {
            name: values.companyName.trim(),
            branchName: values.branchName.trim(),
            mobile: values.companyMobile.trim(),
            address: values.companyAddress.trim(),
            logoDataUrl,
          },
          admin: {
            fullName: values.adminFullName.trim(),
            username: values.adminUsername.trim(),
            mobile: values.adminMobile.trim(),
            password: values.adminPassword,
          },
        },
        controller.signal
      )

      setCompletedSummary({
        companyName: result.company?.name || values.companyName.trim(),
        adminUsername: result.admin?.username || values.adminUsername.trim(),
      })
      setSetupCompleted(true)
      setStage(4)
    } catch (error) {
      if (error.name !== 'CanceledError' && error.name !== 'AbortError') {
        setSubmitError(
          extractApiError(
            error,
            'Unable to complete initial setup. Please try again.'
          )
        )
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const addressErrorId = errors.companyAddress
    ? 'setup-company-address-error'
    : undefined

  return (
    <AuthLayout
      title="First-Time Setup"
      subtitle="Configure your finance company details and create the initial administrator account."
      maxWidthClass="max-w-[540px]"
    >
      {/* 3-Step Progress Indicator */}
      <nav aria-label="First-time setup progress" className="mb-6">
        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {SETUP_STEPS.map(({ step, label }) => {
            const isActive = stage === step
            const isDone = stage > step || setupCompleted

            return (
              <li
                key={step}
                aria-current={isActive ? 'step' : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? 'border-[#111111] bg-[#111111] text-white'
                    : isDone
                      ? 'border-[#111111] bg-white text-[#111111]'
                      : 'border-[#E5E7EB] bg-white text-[#9CA3AF]'
                }`}
              >
                {isDone ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <span>{step}.</span>
                )}
                <span className="truncate">{label}</span>
              </li>
            )
          })}
        </ol>
      </nav>

      {isCheckingStatus ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 py-8 text-sm text-[#4B5563]"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#111111]" aria-hidden="true" />
          <span>Checking setup status...</span>
        </div>
      ) : null}

      {!isCheckingStatus && statusCheckError ? (
        <div className="mb-4">
          <StatusBanner
            tone="error"
            title="Server connection issue"
            message={statusCheckError}
          />
        </div>
      ) : null}

      {/* Step 1: Company Details */}
      {!isCheckingStatus && stage === 1 ? (
        <form
          onSubmit={handleCompanyNext}
          noValidate
          className="flex flex-col gap-4"
        >
          <FormField
            id="setup-company-name"
            name="companyName"
            label="Finance Company Name"
            value={values.companyName}
            onChange={handleChange('companyName')}
            onBlur={handleBlur('companyName')}
            error={errors.companyName}
            required
            autoComplete="organization"
            enterKeyHint="next"
            inputRef={registerRef('companyName')}
          />

          <FormField
            id="setup-branch-name"
            name="branchName"
            label="Branch Name"
            value={values.branchName}
            onChange={handleChange('branchName')}
            enterKeyHint="next"
          />

          <FormField
            id="setup-company-mobile"
            name="companyMobile"
            label="Mobile Number"
            type="tel"
            inputMode="tel"
            value={values.companyMobile}
            onChange={handleChange('companyMobile')}
            onBlur={handleBlur('companyMobile')}
            error={errors.companyMobile}
            hint="10-digit Indian mobile number (starts with 6–9)."
            required
            autoComplete="tel"
            enterKeyHint="next"
            inputRef={registerRef('companyMobile')}
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="setup-company-address"
              className="text-sm font-medium text-[#111111]"
            >
              Company Address
              <span className="ml-1 text-[#6B7280]" aria-hidden="true">
                *
              </span>
            </label>
            <textarea
              ref={registerRef('companyAddress')}
              id="setup-company-address"
              name="companyAddress"
              rows={3}
              required
              value={values.companyAddress}
              onChange={handleChange('companyAddress')}
              onBlur={handleBlur('companyAddress')}
              autoComplete="street-address"
              aria-invalid={errors.companyAddress ? 'true' : undefined}
              aria-describedby={addressErrorId}
              className={`min-h-[84px] w-full rounded-lg border bg-white px-3.5 py-2.5 text-base text-[#111111] placeholder:text-[#9CA3AF] transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#111111] sm:text-sm ${
                errors.companyAddress
                  ? 'border-[#111111]'
                  : 'border-[#E5E7EB] hover:border-[#9CA3AF] focus:border-[#111111]'
              }`}
            />
            {errors.companyAddress ? (
              <p
                id={addressErrorId}
                className="text-xs font-medium text-[#111111]"
              >
                {errors.companyAddress}
              </p>
            ) : null}
          </div>

          <LogoUploadField
            file={logoFile}
            previewUrl={logoPreviewUrl}
            error={logoError}
            onSelectLogo={handleSelectLogo}
            onRemoveLogo={handleRemoveLogo}
            onError={setLogoError}
          />

          <div className="mt-2 flex flex-col gap-3">
            <button
              type="submit"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              Next: Admin Account
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <Link
              to="/"
              className="text-center text-sm font-medium text-[#4B5563] underline-offset-4 hover:text-[#111111] hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              Back to Login
            </Link>
          </div>
        </form>
      ) : null}

      {/* Step 2: Initial Admin Account */}
      {!isCheckingStatus && stage === 2 ? (
        <form
          onSubmit={handleAdminNext}
          noValidate
          className="flex flex-col gap-4"
        >
          <FormField
            id="setup-admin-full-name"
            name="adminFullName"
            label="Admin Full Name"
            value={values.adminFullName}
            onChange={handleChange('adminFullName')}
            onBlur={handleBlur('adminFullName')}
            error={errors.adminFullName}
            required
            autoComplete="name"
            enterKeyHint="next"
            inputRef={registerRef('adminFullName')}
          />

          <FormField
            id="setup-admin-username"
            name="adminUsername"
            label="Username"
            value={values.adminUsername}
            onChange={handleChange('adminUsername')}
            onBlur={handleBlur('adminUsername')}
            error={errors.adminUsername}
            hint="3–30 characters; letters, numbers, '.', '_', or '-'."
            required
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            inputRef={registerRef('adminUsername')}
          />

          <FormField
            id="setup-admin-mobile"
            name="adminMobile"
            label="Mobile Number"
            type="tel"
            inputMode="tel"
            value={values.adminMobile}
            onChange={handleChange('adminMobile')}
            onBlur={handleBlur('adminMobile')}
            error={errors.adminMobile}
            hint="10-digit Indian mobile number (starts with 6–9)."
            required
            autoComplete="tel"
            enterKeyHint="next"
            inputRef={registerRef('adminMobile')}
          />

          <PasswordField
            id="setup-admin-password"
            name="adminPassword"
            label="Password"
            value={values.adminPassword}
            onChange={handleChange('adminPassword')}
            onBlur={handleBlur('adminPassword')}
            error={errors.adminPassword}
            required
            autoComplete="new-password"
            enterKeyHint="next"
            inputRef={registerRef('adminPassword')}
          />

          <PasswordStrengthMeter evaluation={passwordEval} />

          <PasswordField
            id="setup-admin-confirm-password"
            name="adminConfirmPassword"
            label="Confirm Password"
            value={values.adminConfirmPassword}
            onChange={handleChange('adminConfirmPassword')}
            onBlur={handleBlur('adminConfirmPassword')}
            error={errors.adminConfirmPassword}
            required
            autoComplete="new-password"
            enterKeyHint="done"
            inputRef={registerRef('adminConfirmPassword')}
          />

          <div className="mt-2 flex flex-col gap-3 sm:flex-row-reverse">
            <button
              type="submit"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              Next: Review &amp; Confirm
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setStage(1)}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#111111] bg-white px-4 text-sm font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </button>
          </div>
        </form>
      ) : null}

      {/* Step 3: Review & Confirm */}
      {!isCheckingStatus && stage === 3 ? (
        <div className="flex flex-col gap-4">
          {submitError ? (
            <StatusBanner tone="error" title="Setup error" message={submitError} />
          ) : null}

          <SetupReviewStep
            company={{
              name: values.companyName.trim(),
              branchName: values.branchName.trim(),
              mobile: values.companyMobile.trim(),
              address: values.companyAddress.trim(),
            }}
            admin={{
              fullName: values.adminFullName.trim(),
              username: values.adminUsername.trim(),
              mobile: values.adminMobile.trim(),
            }}
            logoFile={logoFile}
            logoPreviewUrl={logoPreviewUrl}
            onEditCompany={() => setStage(1)}
            onEditAdmin={() => setStage(2)}
            onBack={() => setStage(2)}
            onConfirm={handleConfirmSetup}
            isSubmitting={isSubmitting}
            isDisabled={setupCompleted}
          />
        </div>
      ) : null}

      {/* Step 4: Setup Completion */}
      {!isCheckingStatus && stage === 4 && setupCompleted ? (
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-full border border-[#111111] bg-[#111111] text-white"
            aria-hidden="true"
          >
            <CheckCircle2 className="h-6 w-6" />
          </div>

          <div>
            <h2 className="text-lg font-semibold text-[#111111]">
              {adminMissingWhileLocked
                ? 'Setup Locked'
                : 'Initial Setup Completed'}
            </h2>
            <p className="mt-1.5 text-sm text-[#4B5563]">
              {adminMissingWhileLocked
                ? 'This installation has already been initialized and public setup is permanently locked.'
                : 'Your Loan Pro Management workspace has been configured and saved.'}
            </p>
          </div>

          {adminMissingWhileLocked ? (
            <div className="w-full text-left">
              <StatusBanner
                tone="error"
                title="Administrator account unavailable"
                message="No active administrator account was found. Public setup cannot recreate the Admin; an authorized operator must run the server CLI recovery command."
              />
            </div>
          ) : null}

          <dl className="w-full divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-1 text-left">
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-xs font-medium text-[#6B7280]">
                Company Name
              </dt>
              <dd className="text-sm font-semibold text-[#111111]">
                {completedSummary?.companyName}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-xs font-medium text-[#6B7280]">
                Admin Account
              </dt>
              <dd className="text-sm font-semibold text-[#111111]">
                {completedSummary?.adminUsername}
              </dd>
            </div>
          </dl>

          <Link
            to="/"
            className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]"
          >
            Continue to Login
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      ) : null}
    </AuthLayout>
  )
}
