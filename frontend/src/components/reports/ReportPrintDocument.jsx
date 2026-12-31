/**
 * Reusable official corporate A4 landscape print document layout for all reports.
 * Mirrors the backend corporate PDF export structure:
 * - Repeating corporate masthead (company logo, name, branch, address, contact,
 *   report title, subtitle, and generation timestamp)
 * - Reporting period & applied filters metadata strip
 * - Executive summary 3-column grid
 * - One or more proportional register tables with repeating dark navy headers,
 *   dynamically aligned totals row, and clean empty states
 * - End-of-report confidentiality & attestation notice
 */
function buildPrintTotalsCells(columns = [], totalsRow = null) {
  if (!totalsRow || !columns.length) return null

  const firstMetricIndex = columns.findIndex((col) =>
    Object.prototype.hasOwnProperty.call(totalsRow, col.key),
  )
  const labelSpan = firstMetricIndex > 0 ? firstMetricIndex : 1
  const trailingColumns = columns.slice(labelSpan)

  return (
    <tr className="border-t border-[#94A3B8] bg-[#F1F5F9] font-bold text-[#17253B]">
      <td colSpan={labelSpan} className="px-1.5 py-2 text-left">
        {totalsRow.totalLabel || 'Totals'}
      </td>
      {trailingColumns.map((col) => (
        <td
          key={col.key}
          className={`border-l border-[#CBD5E1] px-1.5 py-2 tabular-nums ${
            col.align === 'right'
              ? 'text-right'
              : col.align === 'center'
                ? 'text-center'
                : 'text-left'
          }`}
        >
          {totalsRow[col.key] ?? ''}
        </td>
      ))}
    </tr>
  )
}

export default function ReportPrintDocument({
  companyProfile = {},
  title = 'FINANCIAL REPORT',
  subtitle = 'Management Statement',
  generatedAt = '',
  metaItems = [],
  executiveSummary = [],
  sections = null,
  sectionTitle = 'DETAILED RECORDS',
  countLabel = 'Records',
  columns = [],
  rows = [],
  totalsRow = null,
  emptyMessage = 'No records match the selected reporting criteria.',
  footerNotice = 'Confidential — For Authorized Financial & Internal Management Use Only',
}) {
  const companyName = companyProfile?.companyName || 'Company Report'
  const branchName = String(companyProfile?.branchName || '').trim()
  const address = String(companyProfile?.address || '').trim()
  const mobileNumber = String(companyProfile?.mobileNumber || '').trim()
  const email = String(companyProfile?.email || '').trim()
  const logoDataUrl = String(companyProfile?.logoDataUrl || '').trim()

  const contactParts = []
  if (mobileNumber) contactParts.push(`Phone: ${mobileNumber}`)
  if (email) contactParts.push(`Email: ${email}`)
  const contactLine = contactParts.join('  |  ')

  const normalizedSections =
    Array.isArray(sections) && sections.length > 0
      ? sections
      : [
          {
            key: 'primary',
            title: sectionTitle,
            countLabel,
            columns,
            rows,
            totalsRow,
            emptyMessage,
          },
        ]

  const getAlignClass = (align) => {
    if (align === 'right') return 'text-right'
    if (align === 'center') return 'text-center'
    return 'text-left'
  }

  return (
    <article className="loan-portfolio-print-sheet bg-white text-[#111827]">
      <table className="print-masthead-table">
        <thead>
          <tr>
            <td className="p-0 pb-2.5">
              {/* Corporate Top Accent & Repeating Masthead */}
              <header className="border-t-[3px] border-b border-t-[#17253B] border-b-[#CBD5E1] pt-2.5 pb-2.5">
                <div className="flex items-start justify-between gap-6">
                  <div className="flex min-w-0 items-start gap-3">
                    {logoDataUrl ? (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded border border-[#E2E8F0] bg-white p-0.5">
                        <img
                          src={logoDataUrl}
                          alt={`${companyName} logo`}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                    ) : null}

                    <div className="min-w-0">
                      <h1 className="text-[14pt] leading-tight font-bold tracking-tight text-[#111827]">
                        {companyName}
                      </h1>
                      {branchName &&
                      branchName.toLowerCase() !== companyName.toLowerCase() ? (
                        <p className="mt-0.5 text-[8pt] font-medium text-[#475569]">
                          Branch: {branchName}
                        </p>
                      ) : null}
                      {address ? (
                        <p className="mt-0.5 max-w-[440px] break-words text-[8pt] leading-snug text-[#4B5563]">
                          {address}
                        </p>
                      ) : null}
                      {contactLine ? (
                        <p className="mt-0.5 text-[8pt] leading-snug text-[#4B5563]">
                          {contactLine}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <h2 className="text-[14pt] leading-tight font-bold tracking-wide text-[#17253B]">
                      {title}
                    </h2>
                    {subtitle ? (
                      <p className="mt-0.5 text-[8.5pt] font-medium text-[#475569]">
                        {subtitle}
                      </p>
                    ) : null}
                    {generatedAt ? (
                      <p className="mt-0.5 text-[7.5pt] tabular-nums text-[#64748B]">
                        Generated On: {generatedAt}
                      </p>
                    ) : null}
                  </div>
                </div>
              </header>
            </td>
          </tr>
        </thead>

        <tbody>
          <tr>
            <td className="p-0">
              {/* Reporting Period & Applied Filters */}
              {metaItems.length > 0 ? (
                <div
                  className="grid border border-[#CBD5E1] bg-[#F8FAFC] text-[7.5pt]"
                  style={{
                    gridTemplateColumns: `repeat(${metaItems.length}, minmax(0, 1fr))`,
                  }}
                >
                  {metaItems.map((item, idx) => (
                    <div
                      key={item.label}
                      className={`px-2.5 py-1.5 ${idx > 0 ? 'border-l border-[#CBD5E1]' : ''}`}
                    >
                      <span className="font-semibold text-[#4B5563]">
                        {item.label}:{' '}
                      </span>
                      <span className="font-medium text-[#111827]">
                        {item.value}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Executive Summary */}
              {executiveSummary.length > 0 ? (
                <section className="print-avoid-break mt-3">
                  <h3 className="print-section-heading mb-1.5 text-[8.5pt] font-bold tracking-wider text-[#17253B] uppercase">
                    EXECUTIVE SUMMARY
                  </h3>
                  <div className="grid grid-cols-3 border border-[#CBD5E1]">
                    {executiveSummary.map((item, idx) => {
                      const rowIdx = Math.floor(idx / 3)
                      const colIdx = idx % 3
                      return (
                        <div
                          key={item.label}
                          className={`px-3 py-2 ${
                            rowIdx % 2 === 0 ? 'bg-[#FCFDFE]' : 'bg-white'
                          } ${colIdx > 0 ? 'border-l border-[#CBD5E1]' : ''} ${
                            rowIdx > 0 ? 'border-t border-[#CBD5E1]' : ''
                          }`}
                        >
                          <p className="text-[6.8pt] font-bold tracking-wider text-[#64748B] uppercase">
                            {item.label}
                          </p>
                          <p className="mt-0.5 text-[10pt] font-bold tabular-nums text-[#111827]">
                            {item.value}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                </section>
              ) : null}

              {/* Register Section(s) */}
              {normalizedSections.map((section, sIdx) => {
                const secCols = section.columns || []
                const secRows = section.rows || []
                const secCountLabel = section.countLabel || 'Records'
                return (
                  <section
                    key={section.key || sIdx}
                    className={sIdx === 0 ? 'mt-3.5' : 'mt-4'}
                  >
                    <div className="print-section-heading mb-1.5 flex items-baseline justify-between">
                      <h3 className="text-[8.5pt] font-bold tracking-wider text-[#17253B] uppercase">
                        {section.title}
                      </h3>
                      <span className="text-[7.5pt] tabular-nums text-[#64748B]">
                        Total {secCountLabel}: {secRows.length}
                      </span>
                    </div>

                    <table className="print-register-table border border-[#CBD5E1] text-[7.3pt]">
                      <colgroup>
                        {secCols.map((col) => (
                          <col
                            key={col.key}
                            style={{ width: col.printWidth || col.width }}
                          />
                        ))}
                      </colgroup>
                      <thead>
                        <tr className="bg-[#17253B] text-white">
                          {secCols.map((col, cIdx) => (
                            <th
                              key={col.key}
                              className={`px-1.5 py-2 leading-tight font-bold ${getAlignClass(col.align)} ${
                                cIdx > 0 ? 'border-l border-[#334155]' : ''
                              }`}
                            >
                              {col.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {secRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={Math.max(secCols.length, 1)}
                              className="border-t border-[#CBD5E1] bg-[#FAFAFA] px-4 py-6 text-center text-[8.5pt] text-[#4B5563]"
                            >
                              {section.emptyMessage || emptyMessage}
                            </td>
                          </tr>
                        ) : (
                          <>
                            {secRows.map((row, rIdx) => (
                              <tr
                                key={
                                  row.id ??
                                  row.loanCode ??
                                  row.monthKey ??
                                  row.collectorId ??
                                  row.category ??
                                  rIdx
                                }
                                className={
                                  rIdx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'
                                }
                              >
                                {secCols.map((col, cIdx) => (
                                  <td
                                    key={col.key}
                                    className={`border-t border-[#E2E8F0] px-1.5 py-1.5 align-middle break-words leading-snug ${getAlignClass(col.align)} ${
                                      col.printCellClassName || 'text-[#111827]'
                                    } ${cIdx > 0 ? 'border-l border-[#E2E8F0]' : ''}`}
                                  >
                                    {col.printRender
                                      ? col.printRender(row)
                                      : col.render
                                        ? col.render(row)
                                        : (row[col.key] ?? '—')}
                                  </td>
                                ))}
                              </tr>
                            ))}
                            {buildPrintTotalsCells(secCols, section.totalsRow)}
                          </>
                        )}
                      </tbody>
                    </table>
                  </section>
                )
              })}

              {/* End-of-report attestation line */}
              <footer className="print-avoid-break mt-3 flex items-center justify-between border-t border-[#CBD5E1] pt-1.5 text-[7pt] text-[#64748B]">
                <span>
                  {companyName} — {footerNotice}
                </span>
                {generatedAt ? <span>Report Timestamp: {generatedAt}</span> : null}
              </footer>
            </td>
          </tr>
        </tbody>
      </table>
    </article>
  )
}
