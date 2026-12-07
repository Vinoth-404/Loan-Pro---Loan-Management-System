import { useCallback, useEffect, useState } from 'react'
import { extractApiError } from '../services/api'
import { downloadReportExport, getReportData } from '../services/reportService'

export function useReportData(reportKey, params) {
  const [data, setData] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [exportingFormat, setExportingFormat] = useState('')
  const [exportError, setExportError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const serializedParams = JSON.stringify(params)

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const parsedParams = JSON.parse(serializedParams)

    Promise.resolve()
      .then(() => {
        if (!active) return null
        setIsLoading(true)
        setErrorMessage('')
        return getReportData(reportKey, parsedParams, controller.signal)
      })
      .then((res) => {
        if (!active || !res) return
        setData(res)
      })
      .catch((error) => {
        if (
          active &&
          error.name !== 'CanceledError' &&
          error.name !== 'AbortError'
        ) {
          setErrorMessage(extractApiError(error, 'Failed to load report.'))
        }
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [reportKey, serializedParams, reloadTick])

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1)
  }, [])

  const handleExport = useCallback(
    async (format) => {
      if (exportingFormat) return
      setExportingFormat(format)
      setExportError('')
      try {
        const parsedParams = JSON.parse(serializedParams)
        await downloadReportExport(reportKey, format, parsedParams)
      } catch (error) {
        setExportError(
          extractApiError(
            error,
            `Failed to export ${format.toUpperCase()} report.`,
          ),
        )
      } finally {
        setExportingFormat('')
      }
    },
    [reportKey, serializedParams, exportingFormat],
  )

  return {
    data,
    isLoading,
    errorMessage,
    exportingFormat,
    exportError,
    retry,
    handleExport,
  }
}
