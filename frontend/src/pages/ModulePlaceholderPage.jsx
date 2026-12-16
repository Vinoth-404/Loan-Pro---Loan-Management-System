import { Link } from 'react-router-dom'
import { ArrowLeft, FolderClock } from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import { APP_UI } from '../components/ui/layoutTokens'
import { useAuth } from '../hooks/useAuth'
import { getPortalHomePath } from '../utils/portalPaths'

export default function ModulePlaceholderPage({ title }) {
  const { user } = useAuth()
  return (
    <AdminLayout title={title}>
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <h2 className={APP_UI.pageTitle}>{title}</h2>
        </div>

        <div className="mx-auto flex min-h-[240px] w-full max-w-2xl flex-col items-center justify-center rounded-xl border border-[#E5E7EB] bg-white p-8 text-center">
          <div
            className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-[#111111]"
            aria-hidden="true"
          >
            <FolderClock className="h-5 w-5" />
          </div>
          <h3 className="text-base font-semibold text-[#111111]">{title}</h3>
          <p className="mt-1.5 text-xs text-[#6B7280]">Not Available Yet</p>
          <Link to={getPortalHomePath(user)} className={`mt-6 ${APP_UI.btnOutlineDark}`}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Dashboard
          </Link>
        </div>
      </div>
    </AdminLayout>
  )
}
