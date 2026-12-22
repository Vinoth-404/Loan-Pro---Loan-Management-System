import api from './api'
import { buildCacheKey, cachedQuery } from '../utils/queryCache'

export function getReportsCatalog(signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: 'reports:catalog',
    staleTimeMs: 60_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get('/reports')
      return data
    },
  })
}

export function getReportData(reportKey, params = {}, signal) {
  return cachedQuery({
    namespace: 'tenant',
    key: buildCacheKey(`reports:${reportKey}`, params),
    staleTimeMs: 15_000,
    signal,
    fetcher: async () => {
      const { data } = await api.get(`/reports/${reportKey}`, { params })
      return data
    },
  })
}

function parseFilename(contentDisposition, fallbackName) {
  if (!contentDisposition) return fallbackName
  const match = /filename="?([^";\n]+)"?/i.exec(contentDisposition)
  return match ? match[1] : fallbackName
}

export async function downloadReportExport(reportKey, format, params = {}) {
  const response = await api.get(`/reports/${reportKey}/export`, {
    params: { ...params, format },
    responseType: 'blob',
  })

  const ext = format === 'pdf' ? 'pdf' : 'xls'
  const filename = parseFilename(
    response.headers?.['content-disposition'],
    `${reportKey}-report.${ext}`,
  )
  const blobUrl = URL.createObjectURL(response.data)
  const anchor = document.createElement('a')
  anchor.href = blobUrl
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
}
