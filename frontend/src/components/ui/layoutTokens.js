/**
 * Shared layout, spacing, sizing, card, filter, table, and modal tokens
 * used across every Loan Pro Management module for uniform alignment.
 */
export const APP_UI = {
  // Page shell & header rhythm
  pageContainer: 'mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-5',
  pageHeaderBar: 'flex min-h-10 flex-wrap items-center justify-between gap-3',
  pageTitle: 'text-lg font-semibold tracking-tight text-[#111111] sm:text-xl',

  // Primary & secondary action buttons
  btnPrimary:
    'inline-flex h-11 sm:h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:opacity-50',
  btnSecondary:
    'inline-flex h-11 sm:h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#FAFAFA] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:opacity-50',
  btnOutlineDark:
    'inline-flex h-11 sm:h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#111111] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] disabled:cursor-not-allowed disabled:opacity-50',
  rowBtn:
    'inline-flex h-10 sm:h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 sm:px-2.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] hover:bg-[#F3F4F6] disabled:cursor-not-allowed disabled:opacity-40',
  rowBtnPrimary:
    'inline-flex h-10 sm:h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-3 sm:px-2.5 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:opacity-40',

  // Search & filter bar
  filterBar: 'flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center',
  filterGroup: 'flex w-full flex-wrap items-center gap-2 sm:w-auto',
  filterSearch:
    'h-11 sm:h-10 w-full rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-8 text-base sm:text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none',
  filterControl:
    'h-11 sm:h-10 w-full sm:w-48 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm sm:text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none',
  filterSelectAuto:
    'h-11 sm:h-10 w-full sm:w-auto sm:min-w-[148px] rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm sm:text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none',
  filterDate:
    'h-11 sm:h-10 w-full sm:w-40 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm sm:text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none',
  filterReset:
    'inline-flex h-11 sm:h-10 w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111] sm:w-auto',

  // Tabs
  tabList: 'flex flex-wrap gap-2',
  tabBtnActive:
    'inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg border border-[#111111] bg-[#111111] px-3.5 text-xs font-medium text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]',
  tabBtnInactive:
    'inline-flex h-10 sm:h-9 items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#111111] hover:text-[#111111] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]',

  // Cards & Grids
  kpiGrid5: 'grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 xl:grid-cols-5',
  kpiGrid4: 'grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 xl:grid-cols-4',
  kpiGrid3: 'grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3',
  metricCard:
    'flex h-full min-h-[104px] min-w-0 flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-4 sm:min-h-[112px] sm:p-5',
  sectionCard:
    'flex min-w-0 flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white',
  sectionCardHeader:
    'flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-2.5 sm:py-1.5',
  detailSectionCard: 'min-w-0 rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5',
  detailSectionHeader:
    'flex min-h-10 flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] pb-3',

  // Tables, Mobile Lists & Pagination
  table: 'w-full min-w-[720px] table-fixed border-collapse text-left',
  tableHeadRow:
    'h-11 border-b border-[#E5E7EB] bg-[#FAFAFA] text-xs font-medium text-[#6B7280]',
  tableHeadCell: 'truncate px-4 py-3',
  tableHeadCellRight: 'truncate px-4 py-3 text-right',
  tableHeadCellCenter: 'truncate px-4 py-3 text-center',
  tableBody: 'divide-y divide-[#E5E7EB] text-xs',
  tableBodyRow: 'h-14 transition-colors hover:bg-[#FAFAFA]',
  tableCell: 'truncate px-4 py-3 text-[#4B5563]',
  tableCellStrong: 'truncate px-4 py-3 font-medium text-[#111111]',
  tableCellAmount:
    'whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-[#111111]',
  tableCellWrap: 'break-words px-4 py-3 text-[#4B5563]',
  tableCellActions: 'px-4 py-3 text-right',
  tableActionsWrap: 'flex flex-wrap items-center justify-end gap-1.5',
  mobileCardList: 'divide-y divide-[#E5E7EB] md:hidden',
  mobileCardItem: 'flex flex-col gap-3 p-4',
  paginationBar:
    'flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-white px-4 py-3 text-xs text-[#6B7280]',

  // Empty, loading & error states
  stateBox:
    'flex min-h-[220px] w-full flex-col items-center justify-center px-4 py-8 text-center sm:min-h-[240px] sm:px-6 sm:py-10',

  // Forms & Modals
  modalFormBody: 'flex flex-col gap-4 p-4 sm:gap-5 sm:p-6',
  modalFormCompact: 'flex flex-col gap-4 p-4 sm:p-6',
  modalSection: 'rounded-xl border border-[#E5E7EB] p-4 sm:p-5',
  modalFooter:
    'flex flex-col-reverse gap-2 border-t border-[#E5E7EB] pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:gap-2.5',
  modalLabel: 'mb-1.5 block text-xs font-medium text-[#111111]',
  modalInput:
    'h-11 sm:h-10 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-base sm:text-sm text-[#111111] placeholder:text-[#9CA3AF] focus:border-[#111111] focus:outline-none disabled:bg-[#F9FAFB] disabled:text-[#6B7280]',
}
