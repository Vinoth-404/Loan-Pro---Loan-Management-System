import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CalendarClock,
  ClipboardCheck,
  MapPin,
  RefreshCw,
  TrendingUp,
} from 'lucide-react'
import AdminLayout from '../components/dashboard/AdminLayout'
import FieldVisitsTab from '../components/fieldOperations/FieldVisitsTab'
import PerformanceTargetsTab from '../components/fieldOperations/PerformanceTargetsTab'
import PromiseToPayTab from '../components/fieldOperations/PromiseToPayTab'
import SettlementTab from '../components/fieldOperations/SettlementTab'
import { APP_UI } from '../components/ui/layoutTokens'
import { useAuth } from '../hooks/useAuth'
import { getCollectorTargets } from '../services/fieldOperationsService'
import { hasUserPermission } from '../utils/portalPaths'

const FIELD_OPS_TABS = [
  { key: 'visits', label: 'Field Visits', icon: MapPin },
  { key: 'promises', label: 'Promise-to-Pay', icon: CalendarClock },
  { key: 'performance', label: 'Targets & Performance', icon: TrendingUp },
  { key: 'settlement', label: 'Daily Settlement', icon: ClipboardCheck },
]

export default function CollectorFieldOperationsPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = String(searchParams.get('tab') || 'visits').trim()
  const activeTab = FIELD_OPS_TABS.some((t) => t.key === rawTab) ? rawTab : 'visits'

  const isSupervisory = Boolean(
    user?.role && user.role !== 'Collector' && user.role !== 'Customer'
  )
  const canViewCustomers = hasUserPermission(user, 'customers.view')
  const canViewLoans = hasUserPermission(user, 'loans.view')
  const canCreate = hasUserPermission(user, 'collections.create')
  const canEdit = isSupervisory && hasUserPermission(user, 'collections.edit')
  const canViewReports = hasUserPermission(user, 'reports.view')

  const [collectors, setCollectors] = useState([])
  const [refreshToken, setRefreshToken] = useState(0)

  useEffect(() => {
    if (!isSupervisory) return undefined
    let active = true
    const controller = new AbortController()

    Promise.allSettled([getCollectorTargets({}, controller.signal)]).then(
      ([targetsResult]) => {
        if (!active || controller.signal.aborted) return
        if (targetsResult.status === 'fulfilled') {
          setCollectors(targetsResult.value?.items || [])
        }
      }
    )

    return () => {
      active = false
      controller.abort()
    }
  }, [isSupervisory, refreshToken])

  const handleTabChange = (nextTab) => {
    setSearchParams({ tab: nextTab }, { replace: true })
  }

  return (
    <AdminLayout title="Field Operations">
      <div className={APP_UI.pageContainer}>
        <div className={APP_UI.pageHeaderBar}>
          <div className={APP_UI.tabList} role="tablist" aria-label="Field Operations Sections">
            {FIELD_OPS_TABS.map(({ key, label, icon: Icon }) => {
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
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={() => setRefreshToken((n) => n + 1)}
            className={APP_UI.btnSecondary}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>

        {activeTab === 'visits' ? (
          <FieldVisitsTab
            collectors={collectors}
            isAdminOrManager={isSupervisory}
            canViewCustomers={canViewCustomers}
            canViewLoans={canViewLoans}
            canCreate={canCreate}
            refreshToken={refreshToken}
          />
        ) : null}

        {activeTab === 'promises' ? (
          <PromiseToPayTab
            collectors={collectors}
            isAdminOrManager={isSupervisory}
            canViewCustomers={canViewCustomers}
            canViewLoans={canViewLoans}
            canCreate={canCreate}
            refreshToken={refreshToken}
          />
        ) : null}

        {activeTab === 'performance' ? (
          <PerformanceTargetsTab
            isAdminOrManager={isSupervisory}
            canEditTargets={canEdit}
            canViewReports={canViewReports}
            refreshToken={refreshToken}
          />
        ) : null}

        {activeTab === 'settlement' ? (
          <SettlementTab
            collectors={collectors}
            currentUserId={user?.id}
            isAdminOrManager={isSupervisory}
            canCreate={canCreate}
            canReview={canEdit}
            refreshToken={refreshToken}
          />
        ) : null}
      </div>
    </AdminLayout>
  )
}
