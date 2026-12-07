import api from './api'

export async function getReportsCatalog(signal) {
  const { data } = await api.get('/reports', { signal })
  return data
}

export async function getReportData(reportKey, params = {}, signal) {
  const { data } = await api.get(`/reports/${reportKey}`, { params, signal })
  return data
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
