import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canManageLoanCollector,
  mergeLoanDetailState,
} from '../src/utils/loanFormat.js'

test('mergeLoanDetailState preserves actorPermissions when omitted after full Draft edit and lifecycle mutations', () => {
  const initialDetail = {
    loan: { id: 1, loanCode: 'LN-00001', status: 'Draft', assignedCollectorId: null },
    schedule: [{ id: 1 }],
    actorPermissions: { canManageCollector: true },
  }
  assert.equal(canManageLoanCollector(initialDetail), true)

  // Full Draft edit returns updated loan without actorPermissions
  const afterFullDraftEdit = mergeLoanDetailState(initialDetail, {
    loan: {
      id: 1,
      loanCode: 'LN-00001',
      status: 'Draft',
      principalAmount: 25000,
      assignedCollectorId: 15,
    },
    schedule: [{ id: 2 }],
  })
  assert.equal(afterFullDraftEdit.loan.principalAmount, 25000)
  assert.equal(afterFullDraftEdit.loan.assignedCollectorId, 15)
  assert.equal(afterFullDraftEdit.actorPermissions?.canManageCollector, true)
  assert.equal(canManageLoanCollector(afterFullDraftEdit), true)

  // Submit -> Pending Approval -> Approve -> Disbursement Pending -> Disburse -> Activate
  let current = afterFullDraftEdit
  for (const nextStatus of [
    'Pending Approval',
    'Approved',
    'Disbursement Pending',
    'Disbursed',
    'Active',
  ]) {
    current = mergeLoanDetailState(current, {
      loan: { ...current.loan, status: nextStatus },
    })
    assert.equal(current.actorPermissions?.canManageCollector, true)
    assert.equal(
      canManageLoanCollector(current),
      true,
      `Manage Collector must remain visible in ${nextStatus} status`,
    )
  }

  // Collateral addition and authorized correction preserve permissions
  current = mergeLoanDetailState(current, {
    loan: { ...current.loan, remarks: 'Corrected note' },
    collaterals: [{ id: 10 }],
  })
  assert.equal(canManageLoanCollector(current), true)
})

test('mergeLoanDetailState adopts fresh actorPermissions when returned and respects terminal statuses', () => {
  const initialDetail = {
    loan: { id: 2, loanCode: 'LN-00002', status: 'Active', assignedCollectorId: 15 },
    actorPermissions: { canManageCollector: true },
  }

  // Fresh permission revocation from server must not be overridden by stale state
  const afterPermissionRevoked = mergeLoanDetailState(initialDetail, {
    loan: { ...initialDetail.loan },
    actorPermissions: { canManageCollector: false },
  })
  assert.equal(afterPermissionRevoked.actorPermissions?.canManageCollector, false)
  assert.equal(canManageLoanCollector(afterPermissionRevoked), false)

  // Terminal loan statuses hide Manage Collector even when permission is true
  for (const terminalStatus of ['Rejected', 'Cancelled', 'Closed']) {
    const terminalState = mergeLoanDetailState(initialDetail, {
      loan: { ...initialDetail.loan, status: terminalStatus },
    })
    assert.equal(terminalState.actorPermissions?.canManageCollector, true)
    assert.equal(
      canManageLoanCollector(terminalState),
      false,
      `Manage Collector must hide in ${terminalStatus} status`,
    )
  }
})

test('canManageLoanCollector stays false when user lacks loans.edit permission', () => {
  const unauthorized = {
    loan: { id: 3, loanCode: 'LN-00003', status: 'Draft', assignedCollectorId: null },
    actorPermissions: { canManageCollector: false },
  }
  assert.equal(canManageLoanCollector(unauthorized), false)

  const afterSubmit = mergeLoanDetailState(unauthorized, {
    loan: { ...unauthorized.loan, status: 'Pending Approval' },
  })
  assert.equal(afterSubmit.actorPermissions?.canManageCollector, false)
  assert.equal(canManageLoanCollector(afterSubmit), false)
})
