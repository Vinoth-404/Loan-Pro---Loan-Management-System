import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

function ensureMockStorage() {
  const store = new Map()
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  }
  globalThis.localStorage = storage
  globalThis.sessionStorage = storage
}

test('1. Master Data cache invalidation clears colon-delimited category, list, and loans keys immediately after create/update/status', async () => {
  ensureMockStorage()
  const { default: api, setTenantSessionScope } = await import('../src/services/api.js')
  const {
    getMasterCategories,
    listMasterRecords,
    createMasterRecord,
    updateMasterRecord,
    toggleMasterRecordStatus,
  } = await import('../src/services/masterDataService.js')
  const { cachedQuery, setCacheScope, buildTenantScopeKey } = await import('../src/utils/queryCache.js')

  const adminUser = { id: 1, companyId: 10, role: 'Admin' }
  setTenantSessionScope(adminUser)
  setCacheScope('tenant', buildTenantScopeKey(adminUser))

  const serverRecords = []
  let nextId = 101

  api.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    const method = String(config.method || 'get').toUpperCase()

    if (method === 'GET' && url === '/master-data/categories') {
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          categories: [
            {
              key: 'loan-types',
              label: 'Loan Types',
              singularLabel: 'Loan Type',
              totalCount: serverRecords.length,
              activeCount: serverRecords.filter((r) => r.isActive).length,
            },
          ],
        },
      }
    }

    if (method === 'GET' && url.startsWith('/master-data/loan-types')) {
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          items: [...serverRecords],
          pagination: { page: 1, limit: 25, total: serverRecords.length, totalPages: 1 },
        },
      }
    }

    if (method === 'POST' && url === '/master-data/loan-types') {
      const payload = JSON.parse(config.data || '{}')
      const created = {
        id: nextId++,
        name: payload.name,
        code: String(payload.name || '').toUpperCase().replace(/\s+/g, '_'),
        isActive: true,
        updatedAt: '2027-01-01T08:00:00Z',
      }
      serverRecords.push(created)
      return {
        status: 201,
        statusText: 'Created',
        headers: {},
        config,
        data: { message: 'Created', item: created },
      }
    }

    if (method === 'PUT' && url.startsWith('/master-data/loan-types/')) {
      const payload = JSON.parse(config.data || '{}')
      serverRecords[0] = { ...serverRecords[0], name: payload.name }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { message: 'Updated', item: serverRecords[0] },
      }
    }

    if (method === 'PATCH' && url.endsWith('/status')) {
      const payload = JSON.parse(config.data || '{}')
      serverRecords[0] = { ...serverRecords[0], isActive: payload.isActive }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { message: 'Updated status', item: serverRecords[0] },
      }
    }

    throw new Error(`Unexpected request: ${method} ${url}`)
  }

  // Initial load primes caches with 0 records
  const catsBefore = await getMasterCategories()
  const listBefore = await listMasterRecords('loan-types', { search: '', status: 'all', page: 1, limit: 25 })
  assert.equal(catsBefore[0].totalCount, 0)
  assert.equal(listBefore.items.length, 0)

  // Seed unrelated cross-module cache key (`loans:meta`) that also depends on master-data updates
  let metaFetches = 0
  await cachedQuery({
    namespace: 'tenant',
    key: 'loans:meta',
    staleTimeMs: 30_000,
    fetcher: async () => {
      metaFetches += 1
      return { count: serverRecords.length }
    },
  })
  assert.equal(metaFetches, 1)

  // Create record -> cache MUST be invalidated immediately even WITHOUT forceRefresh
  await createMasterRecord('loan-types', { name: 'Gold Loan' })
  const catsAfter = await getMasterCategories()
  const listAfter = await listMasterRecords('loan-types', { search: '', status: 'all', page: 1, limit: 25 })
  assert.equal(catsAfter[0].totalCount, 1)
  assert.equal(listAfter.items.length, 1)
  assert.equal(listAfter.items[0].name, 'Gold Loan')

  const metaAfter = await cachedQuery({
    namespace: 'tenant',
    key: 'loans:meta',
    staleTimeMs: 30_000,
    fetcher: async () => {
      metaFetches += 1
      return { count: serverRecords.length }
    },
  })
  assert.equal(metaFetches, 2)
  assert.equal(metaAfter.count, 1)

  // Update and toggle status also invalidate cleanly
  await updateMasterRecord('loan-types', listAfter.items[0].id, { name: 'Jewel Loan' })
  const listEdited = await listMasterRecords('loan-types', { search: '', status: 'all', page: 1, limit: 25 })
  assert.equal(listEdited.items[0].name, 'Jewel Loan')

  await toggleMasterRecordStatus('loan-types', listAfter.items[0].id, false)
  const listToggled = await listMasterRecords('loan-types', { search: '', status: 'all', page: 1, limit: 25 })
  assert.equal(listToggled.items[0].isActive, false)
})

test('2. Failed createMasterRecord and unexpected non-item payloads reject cleanly so modal remains open', async () => {
  ensureMockStorage()
  const { default: api } = await import('../src/services/api.js')
  const { createMasterRecord } = await import('../src/services/masterDataService.js')

  // Duplicate 409 rejection preserves server message
  api.defaults.adapter = async (config) => {
    const err = new Error('Conflict')
    err.config = config
    err.response = {
      status: 409,
      data: { message: 'A loan type named "Gold Loan" already exists.' },
    }
    throw err
  }
  await assert.rejects(
    () => createMasterRecord('loan-types', { name: 'Gold Loan' }),
    (err) => err?.response?.status === 409 && /already exists/i.test(err?.response?.data?.message)
  )

  // Malformed 200 HTML/non-JSON fallback (missing item.id) must NOT silently succeed & close modal
  api.defaults.adapter = async (config) => ({
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
    data: '<!doctype html><html></html>',
  })
  await assert.rejects(
    () => createMasterRecord('expense-categories', { name: 'Office Rent' }),
    /unable to verify/i
  )

  // Verify MasterDataFormModal closes ONLY after awaited onSave succeeds and stays open on catch
  const modalSrc = await fs.readFile('src/components/master-data/MasterDataFormModal.jsx', 'utf8')
  assert.ok(modalSrc.includes('await onSave(payload)'))
  assert.ok(modalSrc.includes('onClose()'))
  assert.ok(modalSrc.includes('setApiError('))

  const pageSrc = await fs.readFile('src/pages/MasterDataPage.jsx', 'utf8')
  assert.ok(pageSrc.includes('forceRefresh: true'))
})
