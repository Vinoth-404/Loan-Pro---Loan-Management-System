import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../../hooks/useTheme'

export default function ThemeToggleButton({ className = '' }) {
  const { isDark, toggleTheme } = useTheme()

  const label = isDark
    ? 'Current theme: Dark — Switch to Light mode'
    : 'Current theme: Light — Switch to Dark mode'

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      data-testid="theme-toggle-button"
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:border-[#374151] dark:bg-[#1F2937] dark:text-[#F9FAFB] dark:hover:border-[#9CA3AF] dark:hover:bg-[#273449] dark:focus-visible:outline-[#F9FAFB] sm:h-9 sm:w-9 ${className}`}
    >
      {isDark ? (
        <Sun className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  )
}
