import { Landmark } from 'lucide-react'
import ThemeToggleButton from '../ui/ThemeToggleButton'

const CURRENT_YEAR = new Date().getFullYear()

export default function AuthLayout({
  title,
  subtitle,
  maxWidthClass = 'max-w-[432px]',
  children,
}) {
  return (
    <div className="lp-app-canvas min-h-dvh overflow-x-clip bg-white text-[#111111] flex flex-col justify-between px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
      <div className="flex w-full justify-end">
        <ThemeToggleButton />
      </div>

      <div
        className={`mx-auto flex w-full ${maxWidthClass} flex-1 flex-col justify-center`}
      >
        {/* Company Brand Header */}
        <header className="mb-4 flex flex-col items-center text-center sm:mb-5">
          <div
            className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-xl border border-[#111111] bg-[#111111] text-white sm:mb-3"
            aria-hidden="true"
          >
            <Landmark className="h-5 w-5 stroke-[1.75]" />
          </div>
          <p className="text-base font-semibold tracking-tight text-[#111111] sm:text-lg">
            Loan Pro Management
          </p>
          <p className="mt-0.5 text-[11px] font-medium uppercase tracking-widest text-[#6B7280]">
            Private Finance Management System
          </p>
        </header>

        {/* Auth Card */}
        <main className="w-full rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-7">
          <div className="mb-4 border-b border-[#E5E7EB] pb-3.5 sm:mb-5">
            <h1 className="text-lg font-semibold tracking-tight text-[#111111] sm:text-xl">
              {title}
            </h1>
            {subtitle ? (
              <p className="mt-1 text-sm text-[#6B7280]">{subtitle}</p>
            ) : null}
          </div>

          {children}
        </main>
      </div>

      <footer className="mt-5 text-center text-xs text-[#6B7280]">
        &copy; {CURRENT_YEAR} Loan Pro Management. All rights reserved.
      </footer>
    </div>
  )
}
