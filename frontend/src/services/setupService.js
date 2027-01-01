import api from './api'

export async function getSetupStatus(signal) {
  const { data } = await api.get('/setup/status', { signal, timeout: 10000 })
  return data
}

export async function submitInitialSetup(payload, signal) {
  const { data } = await api.post('/setup/initialize', payload, { signal })
  return data
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve(null)
      return
    }
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Failed to read selected logo file.'))
    reader.readAsDataURL(file)
  })
}
