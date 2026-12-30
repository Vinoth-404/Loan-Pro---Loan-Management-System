import test from 'node:test'
import assert from 'node:assert/strict'

function setCompileTimeDevEnv(profile) {
  globalThis.__LOAN_PRO_DEV_ENV__ = profile
}

function setSimulatedDevMode(enabled, loc = undefined) {
  globalThis.__LOAN_PRO_TEST_DEV_MODE__ = enabled
  if (loc !== undefined) {
    if (loc === null) {
      delete globalThis.window
    } else {
      globalThis.window = { location: loc }
    }
  }
}

const SINGLE_APP_ADMIN_PROFILE = {
  role: 'admin',
  label: 'ADMIN DEVELOPMENT',
  portalOrigins: {
    admin: 'http://localhost:5173',
    manager: 'http://localhost:5174',
  },
}

test('1. Single-application login routes ALL 4 roles within the primary app (no :5174 handoff)', async () => {
  setSimulatedDevMode(true, { hostname: 'localhost', port: '5173', origin: 'http://localhost:5173' })
  setCompileTimeDevEnv(SINGLE_APP_ADMIN_PROFILE)

  const { resolvePortalNavigation, getPostLoginRoute, getPortalHomePath } =
    await import('../src/utils/portalPaths.js')

  // Admin -> /dashboard
  const adminNav = resolvePortalNavigation({ role: 'Admin', permissions: [] })
  assert.equal(adminNav.path, '/dashboard')
  assert.equal(adminNav.requiresCrossOriginHandoff, false)
  assert.equal(adminNav.targetOrigin, null)

  // Manager -> /manager/dashboard inside same app (no redirect to :5174)
  const mgrNav = resolvePortalNavigation({
    role: 'Manager',
    forcePasswordChange: false,
    permissions: ['dashboard.view', 'customers.view'],
  })
  assert.equal(mgrNav.path, '/manager/dashboard')
  assert.equal(mgrNav.requiresCrossOriginHandoff, false)
  assert.equal(mgrNav.targetOrigin, null)

  // Manager without dashboard.view -> first enabled Manager module inside same app
  const mgrFallback = resolvePortalNavigation({
    role: 'Manager',
    forcePasswordChange: false,
    permissions: ['customers.view', 'loans.view'],
  })
  assert.equal(mgrFallback.path, '/manager/customers')
  assert.equal(mgrFallback.requiresCrossOriginHandoff, false)

  // Manager with no enabled modules -> /manager/profile
  const mgrNoModules = resolvePortalNavigation({
    role: 'Manager',
    forcePasswordChange: false,
    permissions: [],
  })
  assert.equal(mgrNoModules.path, '/manager/profile')
  assert.equal(mgrNoModules.requiresCrossOriginHandoff, false)

  // Manager with forcePasswordChange -> /change-password
  assert.equal(
    getPostLoginRoute({
      role: 'Manager',
      forcePasswordChange: true,
      permissions: ['dashboard.view'],
    }),
    '/change-password'
  )

  // Collector -> /dashboard/collector-dashboard (and /change-password on mandatory first login)
  const collectorNav = resolvePortalNavigation({ role: 'Collector' })
  assert.equal(collectorNav.path, '/dashboard/collector-dashboard')
  assert.equal(collectorNav.requiresCrossOriginHandoff, false)
  assert.equal(
    getPostLoginRoute({ role: 'Collector', forcePasswordChange: true }),
    '/change-password'
  )
  assert.equal(
    getPostLoginRoute({ role: 'Collector', forcePasswordChange: false }),
    '/dashboard/collector-dashboard'
  )

  // Customer -> /dashboard/my-dashboard (and /change-password on mandatory first login)
  const customerNav = resolvePortalNavigation({ role: 'Customer' })
  assert.equal(customerNav.path, '/dashboard/my-dashboard')
  assert.equal(customerNav.requiresCrossOriginHandoff, false)
  assert.equal(
    getPostLoginRoute({ role: 'Customer', forcePasswordChange: true }),
    '/change-password'
  )
  assert.equal(
    getPostLoginRoute({ role: 'Customer', forcePasswordChange: false }),
    '/dashboard/my-dashboard'
  )
  assert.equal(getPortalHomePath('Manager'), '/manager/dashboard')
})

test('2. Manager RBAC path helpers and runtime dev fallback work without leaking into production', async () => {
  const {
    getDevWorkspaceConfig,
    resolveRuntimeDevWorkspaceFromLocation,
  } = await import('../src/utils/devWorkspace.js')
  const {
    hasModuleAccess,
    hasUserPermission,
    isPathAllowedForUser,
    resolvePortalNavigation,
  } = await import('../src/utils/portalPaths.js')

  setCompileTimeDevEnv(undefined)
  setSimulatedDevMode(true, { hostname: 'localhost', port: '5173', origin: 'http://localhost:5173' })
  assert.equal(getDevWorkspaceConfig().role, 'admin')
  assert.equal(getDevWorkspaceConfig().apiBaseUrl, 'http://localhost:5000/api')
  assert.equal(
    resolvePortalNavigation({ role: 'Manager', permissions: ['dashboard.view'] })
      .requiresCrossOriginHandoff,
    false
  )
  assert.equal(
    resolveRuntimeDevWorkspaceFromLocation({ hostname: 'example.com', port: '5173' }),
    null
  )

  // Production build mode disables dev fallback and routes all roles cleanly on same origin
  setSimulatedDevMode(false, { hostname: 'localhost', port: '5173', origin: 'http://localhost:5173' })
  assert.equal(getDevWorkspaceConfig(), null)
  const mgrProd = resolvePortalNavigation({
    role: 'Manager',
    permissions: ['dashboard.view'],
  })
  assert.equal(mgrProd.path, '/manager/dashboard')
  assert.equal(mgrProd.requiresCrossOriginHandoff, false)

  // Security: Manager never gets master_data access or Admin-only routes
  assert.equal(
    hasModuleAccess({ role: 'Manager', permissions: ['master_data.view'] }, 'master_data'),
    false
  )
  assert.equal(
    hasUserPermission({ role: 'Manager', permissions: ['master_data.view'] }, 'master_data.view'),
    false
  )
  assert.equal(isPathAllowedForUser('/dashboard/settings', { role: 'Manager' }), false)
  assert.equal(isPathAllowedForUser('/manager/dashboard', { role: 'Manager' }), true)

  // Security: Customer is restricted strictly to own 6-section Customer Portal routes + own loan details
  assert.equal(isPathAllowedForUser('/dashboard/my-dashboard', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/my-profile', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/loans', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/loans/42', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/payments', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/notifications', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/help', { role: 'Customer' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/collections', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/customers', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/customers/12', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/my-customers', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/accounts/transactions', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/staff', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/reports', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/master-data', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/settings', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/dashboard', { role: 'Customer' }), false)
  assert.equal(isPathAllowedForUser('/manager/dashboard', { role: 'Customer' }), false)

  // Security: Collector is restricted strictly to the 7 Collector Portal modules + allowed detail/report routes
  assert.equal(isPathAllowedForUser('/dashboard/collector-dashboard', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/my-customers', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/customers/15', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/loans', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/loans/21', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/collections', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/reports', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/reports/collections', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/reports/pending-overdue', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/reports/customers', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/collector-notifications', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard/profile', { role: 'Collector' }), true)
  assert.equal(isPathAllowedForUser('/dashboard', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/manager/dashboard', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/accounts/transactions', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/staff', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/master-data', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/settings', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/reports/loans', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/reports/income', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/reports/expenses', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/reports/profit-loss', { role: 'Collector' }), false)
  assert.equal(isPathAllowedForUser('/dashboard/reports/collector-performance', { role: 'Collector' }), false)
})

test('3. Customer Portal pure calculations accurately compute schedules, dashboard KPIs, notifications, and collector contacts', async () => {
  const {
    buildCustomerInstallmentQueue,
    computeCustomerDashboardSummary,
    deriveCustomerNotifications,
    enrichCustomerLoans,
    extractCustomerCollectorContacts,
  } = await import('../src/utils/customerPortalData.js')

  const todayYmd = '2026-12-17'
  const loans = [
    {
      id: 11,
      loanCode: 'LN-00011',
      loanTypeName: 'Personal Loan',
      principalAmount: 50000,
      totalPaid: 10000,
      outstandingAmount: 45000,
      overdueAmount: 5500,
      numberOfInstallments: 3,
      interestRate: 12,
      interestType: 'Flat',
      loanStartDate: '2026-11-01',
      status: 'Active',
      approvedAt: '2026-11-01T10:00:00.000Z',
      disbursedAt: '2026-11-02T10:00:00.000Z',
    },
  ]

  // Use the exact backend GET /api/loans/:id key (`schedule` singular)
  const loanDetailsList = [
    {
      loan: {
        ...loans[0],
        assignedCollectorId: 7,
        assignedCollectorName: 'Abi Collector',
        assignedCollectorMobile: '9876540001',
      },
      schedule: [
        {
          id: 101,
          installmentNumber: 1,
          dueDate: '2026-12-01',
          totalDue: 5500,
          amountPaid: 5500,
          remainingAmount: 0,
          status: 'Paid',
        },
        {
          id: 102,
          installmentNumber: 2,
          dueDate: '2026-12-10',
          totalDue: 5500,
          amountPaid: 0,
          remainingAmount: 5500,
          status: 'Pending',
        },
        {
          id: 103,
          installmentNumber: 3,
          dueDate: '2026-12-20',
          totalDue: 5500,
          amountPaid: 0,
          remainingAmount: 5500,
          status: 'Pending',
        },
      ],
    },
  ]

  const payments = [
    {
      id: 501,
      receiptNumber: 'RCP-00501',
      loanId: 11,
      loanCode: 'LN-00011',
      installmentNumber: 1,
      paymentDate: '2026-12-01',
      totalPaid: 5500,
      paymentMethodName: 'UPI',
      remainingLoanBalance: 45000,
    },
  ]

  // Verify fallback collection items merge cleanly alongside loanDetailsList.schedule
  const queue = buildCustomerInstallmentQueue(loanDetailsList, todayYmd, [
    {
      scheduleId: 104,
      loanId: 11,
      loanCode: 'LN-00011',
      loanStatus: 'Active',
      installmentNumber: 4,
      dueDate: '2026-12-30',
      installmentAmount: 5500,
      paidAmount: 0,
      balanceAmount: 5500,
      status: 'Upcoming',
    },
  ])
  assert.equal(queue.length, 4)
  assert.equal(queue[0].status, 'Overdue')
  assert.equal(queue[0].installmentNumber, 2)
  assert.equal(queue[0].isEligibleForPayment, true)
  assert.equal(queue[1].status, 'Upcoming')
  assert.equal(queue[1].installmentNumber, 3)
  assert.equal(queue[2].status, 'Upcoming')
  assert.equal(queue[2].installmentNumber, 4)
  assert.equal(queue[3].status, 'Paid')
  assert.equal(queue[3].isEligibleForPayment, false)
  assert.equal(
    queue.filter((item) => item.isEligibleForPayment).length,
    3,
  )

  const enriched = enrichCustomerLoans(loans, loanDetailsList, todayYmd)
  assert.equal(enriched[0].totalInstallments, 3)
  assert.equal(enriched[0].paidInstallments, 1)
  assert.equal(enriched[0].remainingInstallments, 2)
  assert.equal(enriched[0].nextDueDate, '2026-12-20')

  const summary = computeCustomerDashboardSummary({
    profileData: {
      financialSummary: {
        totalBorrowed: 50000,
        totalRepaid: 5500,
        pendingAmount: 45000,
        overdueAmount: 5500,
      },
    },
    loans,
    installments: queue,
    payments,
    todayYmd,
  })
  assert.equal(summary.totalLoanAmount, 50000)
  assert.equal(summary.totalAmountPaid, 5500)
  assert.equal(summary.outstandingBalance, 45000)
  assert.equal(summary.nextInstallmentAmount, 5500)
  assert.equal(summary.nextDueDate, '2026-12-20')
  assert.equal(summary.overdueAmount, 5500)

  const notifications = deriveCustomerNotifications({
    loans,
    loanDetailsList,
    payments,
    todayYmd,
  })
  assert.ok(notifications.some((n) => n.id === 'overdue-11-2'))
  assert.ok(notifications.some((n) => n.id === 'upcoming-11-3'))
  assert.ok(notifications.some((n) => n.id === 'payment-501'))
  assert.ok(notifications.some((n) => n.id === 'disbursed-11'))
  assert.ok(notifications.some((n) => n.id === 'approved-11'))

  const contacts = extractCustomerCollectorContacts(
    { customer: {} },
    loanDetailsList,
  )
  assert.equal(contacts.length, 1)
  assert.equal(contacts[0].name, 'Abi Collector')
  assert.equal(contacts[0].mobileNumber, '9876540001')
})

test('4. Collector Portal pure helpers compute portfolio KPIs and verified Admin assignment notifications accurately', async () => {
  const {
    annotateSeenAssignmentNotifications,
    computeCollectorDashboardData,
    deriveCollectorNotifications,
  } = await import('../src/utils/collectorPortalData.js')

  const todayYmd = '2026-12-17'
  const dash = computeCollectorDashboardData({
    customersSummary: { totalCustomers: 4 },
    activeLoansTotal: 3,
    collectionsOverview: {
      summary: {
        collectedToday: 3000,
        pendingCollection: 2500,
        overdueAmount: 1500,
        todaysDue: 5500,
        todaysPendingCount: 1,
        overdueCount: 1,
      },
      items: [
        {
          scheduleId: 202,
          loanId: 12,
          loanCode: 'LN-00012',
          loanStatus: 'Active',
          customerName: 'Ravi Kumar',
          customerMobile: '9876501112',
          installmentNumber: 2,
          dueDate: '2026-12-17',
          balanceAmount: 2500,
          status: 'Due Today',
        },
        {
          scheduleId: 203,
          loanId: 12,
          loanCode: 'LN-00012',
          loanStatus: 'Active',
          customerName: 'Ravi Kumar',
          customerMobile: '9876501112',
          installmentNumber: 3,
          dueDate: '2026-12-20',
          balanceAmount: 2500,
          status: 'Upcoming',
        },
      ],
    },
    overdueData: {
      items: [
        {
          scheduleId: 201,
          loanId: 12,
          loanCode: 'LN-00012',
          customerName: 'Ravi Kumar',
          customerMobile: '9876501112',
          installmentNumber: 1,
          dueDate: '2026-12-10',
          balanceAmount: 1500,
        },
      ],
    },
    recentPayments: [
      {
        id: 701,
        receiptNumber: 'RCP-00701',
        loanCode: 'LN-00012',
        customerName: 'Ravi Kumar',
        installmentNumber: 1,
        paymentDate: '2026-12-17',
        totalPaid: 3000,
        paymentMethodName: 'Cash',
      },
    ],
    todayYmd,
  })

  assert.equal(dash.assignedCustomersCount, 4)
  assert.equal(dash.assignedActiveLoansCount, 3)
  assert.equal(dash.todaysCollection, 3000)
  assert.equal(dash.pendingCollection, 2500)
  assert.equal(dash.overdueAmount, 1500)
  assert.equal(dash.dueTodayAmount, 5500)
  assert.equal(dash.dueAndOverdueQueue.length, 2)
  assert.equal(dash.dueAndOverdueQueue[0].status, 'Overdue')
  assert.equal(dash.dueAndOverdueQueue[1].status, 'Due Today')

  const notifs = deriveCollectorNotifications({
    collectorUserId: 7,
    customerProfiles: [
      {
        customer: {
          id: 31,
          customerCode: 'CUST-00031',
          fullName: 'Ravi Kumar',
          assignedCollectorId: 7,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        auditLogs: [
          {
            id: 901,
            eventType: 'COLLECTOR_ASSIGNED',
            actorRole: 'Admin',
            details: { collectorId: 7 },
            createdAt: '2026-12-16T09:30:00.000Z',
          },
          {
            // Non-Admin event must be ignored
            id: 902,
            eventType: 'COLLECTOR_ASSIGNED',
            actorRole: 'Manager',
            details: { collectorId: 7 },
            createdAt: '2026-12-15T09:30:00.000Z',
          },
          {
            // Assignment to another Collector must be ignored
            id: 903,
            eventType: 'COLLECTOR_REASSIGNED',
            actorRole: 'Admin',
            details: { collectorId: 99 },
            createdAt: '2026-12-14T09:30:00.000Z',
          },
        ],
      },
      {
        // Customer belonging to another Collector must never appear
        customer: {
          id: 32,
          customerCode: 'CUST-00032',
          fullName: 'Other Collector Customer',
          assignedCollectorId: 88,
        },
        auditLogs: [
          {
            id: 904,
            eventType: 'COLLECTOR_ASSIGNED',
            actorRole: 'Admin',
            details: { collectorId: 88 },
            createdAt: '2026-12-17T08:00:00.000Z',
          },
        ],
      },
    ],
    loanDetailsList: [
      {
        loan: {
          id: 12,
          loanCode: 'LN-00012',
          customerName: 'Ravi Kumar',
          principalAmount: 25000,
          assignedCollectorId: 7,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        auditLogs: [
          {
            id: 951,
            eventType: 'LOAN_COLLECTOR_ASSIGNED',
            actorRole: 'Admin',
            details: { collectorId: 7 },
            createdAt: '2026-12-17T10:15:00.000Z',
          },
        ],
      },
      {
        // Loan without verified assignment audit event must NOT fabricate createdAt timestamp
        loan: {
          id: 13,
          loanCode: 'LN-00013',
          customerName: 'Unlogged Loan',
          principalAmount: 10000,
          assignedCollectorId: 7,
          createdAt: '2026-12-05T10:00:00.000Z',
        },
        auditLogs: [
          {
            id: 952,
            eventType: 'LOAN_CREATED',
            actorRole: 'Admin',
            details: {},
            createdAt: '2026-12-05T10:00:00.000Z',
          },
        ],
      },
    ],
    // Legacy non-assignment fields (including ₹0.00 receipts) must never produce notifications
    recentPayments: [{ id: 701, totalPaid: 0 }],
    overdueItems: [{ scheduleId: 201, balanceAmount: 1500 }],
    collectionsItems: [{ scheduleId: 202, balanceAmount: 2500 }],
  })

  assert.equal(notifs.length, 2)
  assert.equal(notifs[0].id, 'loan-assign-12-951')
  assert.equal(notifs[0].type, 'loan_assigned')
  assert.equal(notifs[0].loanAmount, 25000)
  assert.equal(notifs[0].assignedAt, '2026-12-17T10:15:00.000Z')
  assert.equal(notifs[0].linkLabel, 'View Loan')

  assert.equal(notifs[1].id, 'customer-assign-31-901')
  assert.equal(notifs[1].type, 'customer_assigned')
  assert.equal(notifs[1].customerCode, 'CUST-00031')
  assert.equal(notifs[1].assignedAt, '2026-12-16T09:30:00.000Z')
  assert.equal(notifs[1].linkLabel, 'View Customer')

  // Seen-ID persistence prevents treating old assignments as newly assigned repeatedly on refresh
  const firstVisit = annotateSeenAssignmentNotifications(notifs, [])
  assert.equal(firstVisit.items[0].isNew, true)
  assert.equal(firstVisit.items[1].isNew, true)
  const secondVisitAfterRefresh = annotateSeenAssignmentNotifications(
    notifs,
    firstVisit.nextSeenIds,
  )
  assert.equal(secondVisitAfterRefresh.items[0].isNew, false)
  assert.equal(secondVisitAfterRefresh.items[1].isNew, false)
})

test('5. Super Admin API client isolates tokens and session hints from tenant API client', async () => {
  const store = new Map()
  globalThis.sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }

  const tenantApi = await import('../src/services/api.js')
  const saApi = await import('../src/services/superAdminApi.js')

  tenantApi.setAccessToken('tenant-jwt')
  tenantApi.markSessionHint(true)

  assert.equal(saApi.getSuperAdminAccessToken(), null)
  assert.equal(saApi.hasSuperAdminSessionHint(), false)

  saApi.setSuperAdminAccessToken('sa-jwt')
  saApi.markSuperAdminSessionHint(true)

  assert.equal(tenantApi.getAccessToken(), 'tenant-jwt')
  assert.equal(saApi.getSuperAdminAccessToken(), 'sa-jwt')
  assert.equal(store.get('lpm_has_session'), '1')
  assert.equal(store.get('lpm_sa_has_session'), '1')

  saApi.clearSuperAdminAccessToken()
  saApi.markSuperAdminSessionHint(false)
  assert.equal(tenantApi.getAccessToken(), 'tenant-jwt')
  assert.equal(tenantApi.hasSessionHint(), true)

  // Super Admin sidebar, App route wiring, Settings field order, and Login identifier label
  const fs = await import('node:fs/promises')
  const [layoutSrc, appSrc, apiSrc, loginSrc, settingsSrc, companiesSrc, adminSettingsSrc] = await Promise.all([
    fs.readFile(new URL('../src/components/superAdmin/SuperAdminLayout.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/services/superAdminApi.js', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/pages/superAdmin/SuperAdminLoginPage.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/pages/superAdmin/SuperAdminSettingsPage.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/pages/superAdmin/SuperAdminCompaniesPage.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/pages/SettingsPage.jsx', import.meta.url), 'utf8'),
  ])
  assert.match(layoutSrc, /to:\s*'\/super-admin\/settings'/)
  assert.match(layoutSrc, /to:\s*'\/super-admin\/deletion-requests'/)
  assert.doesNotMatch(layoutSrc, /Archived Companies|\/super-admin\/archived/)
  assert.match(appSrc, /path="settings"\s+element=\{<SuperAdminSettingsPage\s*\/>\}/)
  assert.match(appSrc, /path="deletion-requests"/)
  assert.doesNotMatch(appSrc, /SuperAdminArchivedCompaniesPage|path="archived"/)
  assert.doesNotMatch(companiesSrc, /value="Archived"|archiveSuperAdminCompany|CompanyEditModal|\bupdateSuperAdminCompany\b/)
  await assert.rejects(() =>
    fs.access(new URL('../src/components/superAdmin/CompanyEditModal.jsx', import.meta.url))
  )
  assert.match(adminSettingsSrc, /isAdmin \? <AccountDeletionDangerZone \/> : null/)
  assert.match(apiSrc, /\/super-admin\/settings\/password/)
  assert.match(loginSrc, /label="Username or Mobile Number"/)

  const idxName = settingsSrc.indexOf('id="sa-profile-fullname"')
  const idxUser = settingsSrc.indexOf('id="sa-profile-username"')
  const idxMobile = settingsSrc.indexOf('id="sa-profile-mobile"')
  const idxEmail = settingsSrc.indexOf('id="sa-profile-email"')
  assert.ok(idxName > 0 && idxName < idxUser && idxUser < idxMobile && idxMobile < idxEmail)
})

test('6. Cash & Bank module UI, routes, modals, and API methods are removed while Accounts core modules remain', async () => {
  const fs = await import('node:fs/promises')
  const [adminLayoutSrc, appSrc, accountsPageSrc, modalsSrc, serviceSrc] = await Promise.all([
    fs.readFile(new URL('../src/components/dashboard/AdminLayout.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/pages/AccountsPage.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/components/accounts/AccountActionModals.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/services/accountService.js', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(adminLayoutSrc, /Cash & Bank|slug:\s*'cash-bank'/)
  assert.match(adminLayoutSrc, /slug:\s*'transactions'/)
  assert.match(adminLayoutSrc, /slug:\s*'income'/)
  assert.match(adminLayoutSrc, /slug:\s*'expenses'/)
  assert.match(adminLayoutSrc, /slug:\s*'profit-loss'/)

  assert.doesNotMatch(appSrc, /\/accounts\/cash-bank|sectionOverride="cash-bank"/)
  assert.match(appSrc, /path="\/dashboard\/accounts\/\*"/)
  assert.match(appSrc, /path="\/manager\/accounts\/\*"/)

  assert.doesNotMatch(accountsPageSrc, /cash-bank|TransferMoneyModal|CashMovementModal|NewAccountModal|Add Account/)
  assert.doesNotMatch(modalsSrc, /TransferMoneyModal|CashMovementModal|NewAccountModal/)
  assert.doesNotMatch(serviceSrc, /cash-bank|createFinancialAccount|depositToAccount|withdrawFromAccount|transferBetweenAccounts/)
})

test('7. Notification navigation validates role permissions and header/portal wiring across all 4 portals', async () => {
  const {
    getNotificationsPagePath,
    resolveNotificationNavigation,
  } = await import('../src/utils/notificationNavigation.js')

  const notif = { companyId: 1, loanId: 15, customerId: 32 }

  assert.deepEqual(
    resolveNotificationNavigation(notif, { id: 1, role: 'Admin', companyId: 1 }),
    { allowed: true, to: '/dashboard/loans/15' }
  )

  assert.deepEqual(
    resolveNotificationNavigation(notif, {
      id: 2,
      role: 'Manager',
      companyId: 1,
      permissions: ['loans.view'],
    }),
    { allowed: true, to: '/manager/loans/15' }
  )

  assert.deepEqual(
    resolveNotificationNavigation(notif, {
      id: 2,
      role: 'Manager',
      companyId: 1,
      permissions: ['customers.view'],
    }),
    { allowed: true, to: '/manager/customers/32' }
  )

  const deniedMgr = resolveNotificationNavigation(notif, {
    id: 2,
    role: 'Manager',
    companyId: 1,
    permissions: ['reports.view'],
  })
  assert.equal(deniedMgr.allowed, false)
  assert.equal(deniedMgr.to, null)

  assert.deepEqual(
    resolveNotificationNavigation(notif, {
      id: 3,
      role: 'Collector',
      companyId: 1,
      permissions: ['loans.view', 'collections.view'],
    }),
    { allowed: true, to: '/dashboard/loans/15' }
  )

  assert.deepEqual(
    resolveNotificationNavigation(notif, {
      id: 4,
      role: 'Customer',
      companyId: 1,
    }),
    { allowed: true, to: '/dashboard/loans/15' }
  )

  // Cross-company defensive block
  const crossCo = resolveNotificationNavigation(
    { companyId: 2, loanId: 15, customerId: 32 },
    { id: 1, role: 'Admin', companyId: 1 }
  )
  assert.equal(crossCo.allowed, false)

  assert.equal(getNotificationsPagePath({ role: 'Admin' }), '/dashboard/notifications')
  assert.equal(getNotificationsPagePath({ role: 'Manager' }), '/manager/notifications')
  assert.equal(getNotificationsPagePath({ role: 'Collector' }), '/dashboard/collector-notifications')
  assert.equal(getNotificationsPagePath({ role: 'Customer' }), '/dashboard/notifications')

  const fs = await import('node:fs/promises')
  const [adminLayoutSrc, appSrc] = await Promise.all([
    fs.readFile(new URL('../src/components/dashboard/AdminLayout.jsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
  ])
  assert.match(adminLayoutSrc, /<NotificationBellMenu\s*\/>/)
  assert.match(appSrc, /path="\/dashboard\/notifications"/)
  assert.match(appSrc, /path="\/manager\/notifications"/)
  assert.match(appSrc, /path="\/dashboard\/collector-notifications"/)
})

test('14. Company Closure & Permanent Deletion routes and UI modules are properly wired', async () => {
  const fs = await import('node:fs/promises')
  const [appSrc, saLayoutSrc, settingsSrc, routeLoadersSrc, closureSectionSrc] =
    await Promise.all([
      fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
      fs.readFile(
        new URL('../src/components/superAdmin/SuperAdminLayout.jsx', import.meta.url),
        'utf8'
      ),
      fs.readFile(new URL('../src/pages/SettingsPage.jsx', import.meta.url), 'utf8'),
      fs.readFile(
        new URL('../src/utils/routeLoaders.js', import.meta.url),
        'utf8'
      ),
      fs.readFile(
        new URL('../src/components/settings/CompanyClosureSection.jsx', import.meta.url),
        'utf8'
      ),
    ])

  assert.match(appSrc, /path="closure-requests"/)
  assert.match(appSrc, /SuperAdminClosureRequestsPage/)
  assert.match(saLayoutSrc, /\/super-admin\/closure-requests/)
  assert.match(saLayoutSrc, /Company Closure Requests/)
  assert.match(settingsSrc, /Close Company Account/)
  assert.match(settingsSrc, /CompanyClosureSection/)
  assert.match(routeLoadersSrc, /SuperAdminClosureRequestsPage/)

  // Modal spacing, autofill prevention & submit-gating guards
  assert.doesNotMatch(closureSectionSrc, /APP_UI\.modalForm\b/)
  assert.match(closureSectionSrc, /APP_UI\.modalFormBody/)
  assert.match(closureSectionSrc, /name="closureOrganizationPhrase"/)
  assert.match(closureSectionSrc, /autoComplete="new-password"/)
  assert.match(closureSectionSrc, /disabled=\{!canSubmit\}/)
})

test('15. Field Operations Portal routes, sidebar links, permissions and UI modules are properly wired', async () => {
  const { isPathAllowedForUser, rewritePortalPath } = await import(
    '../src/utils/portalPaths.js'
  )

  assert.equal(
    isPathAllowedForUser('/dashboard/field-operations', { role: 'Collector' }),
    true
  )
  assert.equal(
    isPathAllowedForUser('/dashboard/field-operations', { role: 'Admin' }),
    true
  )
  assert.equal(
    isPathAllowedForUser('/manager/field-operations', { role: 'Manager' }),
    true
  )
  assert.equal(
    isPathAllowedForUser('/dashboard/field-operations', { role: 'Customer' }),
    false
  )
  assert.equal(
    rewritePortalPath('/dashboard/field-operations', 'Manager'),
    '/manager/field-operations'
  )

  const fs = await import('node:fs/promises')
  const [
    appSrc,
    layoutSrc,
    routeLoadersSrc,
    collectorDashSrc,
    fieldOpsPageSrc,
    ptpTabSrc,
    visitsTabSrc,
    selectorSrc,
    settlementTabSrc,
  ] = await Promise.all([
    fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
    fs.readFile(
      new URL('../src/components/dashboard/AdminLayout.jsx', import.meta.url),
      'utf8'
    ),
    fs.readFile(new URL('../src/utils/routeLoaders.js', import.meta.url), 'utf8'),
    fs.readFile(
      new URL('../src/pages/CollectorDashboardPage.jsx', import.meta.url),
      'utf8'
    ),
    fs.readFile(
      new URL('../src/pages/CollectorFieldOperationsPage.jsx', import.meta.url),
      'utf8'
    ),
    fs.readFile(
      new URL('../src/components/fieldOperations/PromiseToPayTab.jsx', import.meta.url),
      'utf8'
    ),
    fs.readFile(
      new URL('../src/components/fieldOperations/FieldVisitsTab.jsx', import.meta.url),
      'utf8'
    ),
    fs.readFile(
      new URL('../src/components/fieldOperations/CustomerLoanSelector.jsx', import.meta.url),
      'utf8'
    ),
    fs.readFile(
      new URL('../src/components/fieldOperations/SettlementTab.jsx', import.meta.url),
      'utf8'
    ),
  ])

  assert.match(appSrc, /path="\/dashboard\/field-operations"/)
  assert.match(appSrc, /path="\/manager\/field-operations"/)
  assert.match(appSrc, /CollectorFieldOperationsPage/)
  assert.match(layoutSrc, /to:\s*'\/dashboard\/field-operations'/)
  assert.match(layoutSrc, /label:\s*'Field Operations'/)
  assert.match(routeLoadersSrc, /loadCollectorFieldOperationsPage/)
  assert.match(collectorDashSrc, /\/dashboard\/field-operations\?tab=settlement/)
  assert.match(fieldOpsPageSrc, /FieldVisitsTab/)
  assert.match(fieldOpsPageSrc, /PromiseToPayTab/)
  assert.match(fieldOpsPageSrc, /PerformanceTargetsTab/)
  assert.match(fieldOpsPageSrc, /SettlementTab/)

  // M1: PTP All pill uses statusCounts.all directly (never summing overlapping keys)
  assert.match(ptpTabSrc, /Number\(statusCounts\.all \|\| 0\)/)
  assert.doesNotMatch(ptpTabSrc, /Object\.values\(statusCounts\)\.reduce/)

  // M4: Permission-aware loading & Promise.allSettled
  assert.match(fieldOpsPageSrc, /hasUserPermission\(user,\s*'customers\.view'\)/)
  assert.match(fieldOpsPageSrc, /hasUserPermission\(user,\s*'loans\.view'\)/)
  assert.match(fieldOpsPageSrc, /Promise\.allSettled/)

  // L3: Debounced server-side customer/loan search selector
  assert.match(selectorSrc, /setTimeout\([\s\S]*300\)/)
  assert.match(selectorSrc, /listCustomers\(/)
  assert.match(selectorSrc, /listLoans\(/)
  assert.match(visitsTabSrc, /<CustomerLoanSelector/)
  assert.match(ptpTabSrc, /<CustomerLoanSelector/)

  // Simplified Cash Handover Settlement UI
  assert.match(settlementTabSrc, /Expected Cash/)
  assert.match(settlementTabSrc, /UPI Collections/)
  assert.match(settlementTabSrc, /Bank Collections/)
  assert.match(settlementTabSrc, /Other Digital Collections/)
  assert.match(settlementTabSrc, /Actual Cash Handed Over/)
  assert.match(settlementTabSrc, /Cash Difference/)
  assert.match(settlementTabSrc, /Submit Cash Handover/)
  assert.match(settlementTabSrc, /Confirm Received/)
  assert.match(settlementTabSrc, /Mark Discrepancy/)
  assert.doesNotMatch(settlementTabSrc, /Actual Non-Cash Reconciled/)
  assert.doesNotMatch(settlementTabSrc, /Handover Notes/)
  assert.doesNotMatch(settlementTabSrc, /Save Draft/)
  assert.doesNotMatch(settlementTabSrc, /max-w-2xl/)
  assert.match(settlementTabSrc, /lg:grid-cols-4/)
  assert.match(settlementTabSrc, /md:grid-cols-2/)
  assert.match(settlementTabSrc, /w-full sm:w-auto/)
})

test('14. Customer Self-Service Portal: routes, EMI schedule statuses, Quick Access & Support', async () => {
  const { isPathAllowedForUser, getPortalHomePath } = await import(
    '../src/utils/portalPaths.js'
  )
  const { getCustomerInstallmentStatus, computeCustomerDashboardSummary } =
    await import('../src/utils/customerPortalData.js')
  const { resolveNotificationNavigation } = await import(
    '../src/utils/notificationNavigation.js'
  )

  const customerUser = { role: 'Customer', companyId: 10 }
  assert.equal(getPortalHomePath(customerUser), '/dashboard/my-dashboard')
  assert.equal(isPathAllowedForUser('/dashboard/my-dashboard', customerUser), true)
  assert.equal(isPathAllowedForUser('/dashboard/emi-schedule', customerUser), true)
  assert.equal(isPathAllowedForUser('/dashboard/payments', customerUser), true)
  assert.equal(isPathAllowedForUser('/dashboard/help', customerUser), true)
  assert.equal(isPathAllowedForUser('/dashboard/my-profile', customerUser), true)
  assert.equal(isPathAllowedForUser('/dashboard/support', customerUser), false)
  assert.equal(isPathAllowedForUser('/dashboard/customers', customerUser), false)

  // EMI schedule classification: Paid / Overdue / Partially Paid / Upcoming
  assert.equal(
    getCustomerInstallmentStatus({
      dueDate: '2026-04-01',
      paidAmount: 1000,
      remainingAmount: 0,
      persistedStatus: 'Paid',
      todayYmd: '2026-04-10',
    }),
    'Paid'
  )
  assert.equal(
    getCustomerInstallmentStatus({
      dueDate: '2026-04-05',
      paidAmount: 500,
      remainingAmount: 500,
      persistedStatus: 'Overdue',
      todayYmd: '2026-04-10',
    }),
    'Overdue'
  )
  assert.equal(
    getCustomerInstallmentStatus({
      dueDate: '2026-04-12',
      paidAmount: 300,
      remainingAmount: 700,
      persistedStatus: 'Upcoming',
      todayYmd: '2026-04-10',
    }),
    'Partially Paid'
  )
  assert.equal(
    getCustomerInstallmentStatus({
      dueDate: '2026-04-12',
      paidAmount: 0,
      remainingAmount: 1000,
      persistedStatus: 'Upcoming',
      todayYmd: '2026-04-10',
    }),
    'Upcoming'
  )

  // Dashboard active loans summary count
  const summary = computeCustomerDashboardSummary({
    loans: [
      { id: 1, status: 'Active', principalAmount: 10000, totalPaid: 2000, outstandingAmount: 8000 },
      { id: 2, status: 'Closed', principalAmount: 5000, totalPaid: 5000, outstandingAmount: 0 },
    ],
    installments: [],
    payments: [],
    todayYmd: '2026-04-10',
  })
  assert.equal(summary.activeLoansCount, 1)

  // Support notification deep links to /dashboard/help
  assert.deepEqual(
    resolveNotificationNavigation(
      { companyId: 10, notificationType: 'SUPPORT_UPDATE', supportRequestId: 5 },
      customerUser
    ),
    { allowed: true, to: '/dashboard/help' }
  )

  const fs = await import('node:fs/promises')
  const [appSrc, layoutSrc, custDashSrc, emiPageSrc, helpPageSrc, profileSrc] =
    await Promise.all([
      fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
      fs.readFile(
        new URL('../src/components/dashboard/AdminLayout.jsx', import.meta.url),
        'utf8'
      ),
      fs.readFile(
        new URL('../src/pages/CustomerDashboardPage.jsx', import.meta.url),
        'utf8'
      ),
      fs.readFile(
        new URL('../src/pages/CustomerEmiSchedulePage.jsx', import.meta.url),
        'utf8'
      ),
      fs.readFile(
        new URL('../src/pages/CustomerHelpPage.jsx', import.meta.url),
        'utf8'
      ),
      fs.readFile(
        new URL('../src/pages/CustomerProfilePage.jsx', import.meta.url),
        'utf8'
      ),
    ])

  assert.match(appSrc, /path="\/dashboard\/emi-schedule"/)
  assert.match(appSrc, /path="\/dashboard\/support"/)
  assert.match(appSrc, /path="\/manager\/support"/)
  assert.match(layoutSrc, /to:\s*'\/dashboard\/emi-schedule'/)
  assert.match(layoutSrc, /label:\s*'EMI Schedule'/)
  assert.match(layoutSrc, /to:\s*'\/dashboard\/support'/)
  assert.match(custDashSrc, /Total Active Loans/)
  assert.match(custDashSrc, /Total Outstanding Amount/)
  assert.match(custDashSrc, /Total Amount Repaid/)
  assert.match(custDashSrc, /Next EMI Due Date/)
  assert.match(custDashSrc, /Next EMI Amount/)
  assert.doesNotMatch(custDashSrc, /Quick Access/)
  assert.doesNotMatch(custDashSrc, /Receipts & Statements/)
  assert.match(custDashSrc, /Upcoming Payments/)
  assert.match(custDashSrc, /Recent Payments/)
  assert.match(emiPageSrc, /'Partially Paid'/)
  assert.match(helpPageSrc, /New Support Request/)
  assert.match(profileSrc, /CustomerSelfEditModal/)
  assert.match(profileSrc, /CustomerSecurityPanel/)
})
