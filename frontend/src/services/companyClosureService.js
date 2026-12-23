import api from './api.js'

export async function getCompanyClosureWorkspace(signal) {
  const { data } = await api.get('/company-closure', { signal })
  return data
}

export async function submitCompanyClosureRequest(payload) {
  const { data } = await api.post('/company-closure', payload)
  return data
}

export async function withdrawCompanyClosureRequest(requestId) {
  const { data } = await api.post(`/company-closure/${requestId}/withdraw`)
  return data
}

export async function acknowledgeClosureRejection(requestId) {
  const { data } = await api.post(
    `/company-closure/${requestId}/acknowledge-rejection`
  )
  return data
}

export async function downloadCompanyClosureExport() {
  const response = await api.get('/company-closure/export', {
    responseType: 'blob',
  })
  const disposition = response.headers?.['content-disposition'] || ''
  const match = disposition.match(/filename="?([^"]+)"?/i)
  const fileName = match ? match[1] : 'loan-pro-company-export.json'
  const checksum = response.headers?.['x-export-checksum'] || ''

  const blobUrl = URL.createObjectURL(response.data)
  try {
    const link = document.createElement('a')
    link.href = blobUrl
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    URL.revokeObjectURL(blobUrl)
  }

  return { fileName, checksum }
}
