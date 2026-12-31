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

export function useReportPrint({ reportKey, params, data }) {
  const [printSnapshot, setPrintSnapshot] = useState(null)
  const [isPreparingPrint, setIsPreparingPrint] = useState(false)
  const serializedParams = JSON.stringify(params)

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintSnapshot(null)
    }
    window.addEventListener('afterprint', handleAfterPrint)
    return () => window.removeEventListener('afterprint', handleAfterPrint)
  }, [])

  const handlePrint = useCallback(async () => {
    if (isPreparingPrint) return
    const total = Number(data?.pagination?.total || 0)
    const loadedCount = Array.isArray(data?.items) ? data.items.length : 0
    const detailTotal = Number(data?.detailPagination?.total || 0)
    const detailLoadedCount = Array.isArray(data?.detailRecords)
      ? data.detailRecords.length
      : 0

    const needsFullPrimary = total > loadedCount
    const needsFullDetail = detailTotal > detailLoadedCount

    if (!needsFullPrimary && !needsFullDetail) {
      setPrintSnapshot(data)
      requestAnimationFrame(() => window.print())
      return
    }

    setIsPreparingPrint(true)
    try {
      const parsedParams = JSON.parse(serializedParams)
      const firstPageRes = await getReportData(reportKey, {
        ...parsedParams,
        page: 1,
        limit: 100,
      })

      let mergedItems = Array.isArray(firstPageRes?.items)
        ? [...firstPageRes.items]
        : []
      const primaryTotalPages = Number(
        firstPageRes?.pagination?.totalPages || 1,
      )

      let mergedDetailRecords = Array.isArray(firstPageRes?.detailRecords)
        ? [...firstPageRes.detailRecords]
        : []
      const detailTotalPages = Number(
        firstPageRes?.detailPagination?.totalPages || 1,
      )

      const maxPages = Math.max(primaryTotalPages, detailTotalPages)
      for (let nextPage = 2; nextPage <= maxPages; nextPage += 1) {
        const pageRes = await getReportData(reportKey, {
          ...parsedParams,
          page: nextPage,
          limit: 100,
        })
        if (nextPage <= primaryTotalPages && Array.isArray(pageRes?.items)) {
          mergedItems = mergedItems.concat(pageRes.items)
        }
        if (
          nextPage <= detailTotalPages &&
          Array.isArray(pageRes?.detailRecords)
        ) {
          mergedDetailRecords = mergedDetailRecords.concat(
            pageRes.detailRecords,
          )
        }
      }

      setPrintSnapshot({
        ...firstPageRes,
        items: mergedItems,
        ...(Array.isArray(firstPageRes?.detailRecords)
          ? { detailRecords: mergedDetailRecords }
          : {}),
      })
      setTimeout(() => window.print(), 60)
    } catch {
      setPrintSnapshot(data)
      setTimeout(() => window.print(), 60)
    } finally {
      setIsPreparingPrint(false)
    }
  }, [data, isPreparingPrint, reportKey, serializedParams])

  return {
    printData: printSnapshot || data,
    isPreparingPrint,
    handlePrint,
  }
}
