import { APP_UI } from '../ui/layoutTokens'

export const ACCOUNTS_UI = {
  actionBar:
    'flex min-h-10 flex-wrap items-center justify-start gap-2 sm:justify-end',
  filterBar: APP_UI.filterBar,
  pageBtnPrimary: APP_UI.btnPrimary,
  pageBtnSecondary: APP_UI.btnSecondary,
  filterSearch: APP_UI.filterSearch,
  filterControl: APP_UI.filterControl,
  filterDate: APP_UI.filterDate,
  filterReset: APP_UI.filterReset,
  cardGridThree: APP_UI.kpiGrid3,
  cardGridSummary: 'grid grid-cols-1 gap-5 sm:grid-cols-3',
  sectionCard: APP_UI.sectionCard,
  sectionCardHeader: APP_UI.sectionCardHeader,
  table: 'w-full table-fixed border-collapse text-center',
  tableMin6: 'min-w-[780px]',
  tableMin7: 'min-w-[910px]',
  tableHeadRow: APP_UI.tableHeadRow,
  tableHeadCell: APP_UI.tableHeadCellCenter,
  tableBody: APP_UI.tableBody,
  tableBodyRow: APP_UI.tableBodyRow,
  tableCell: 'truncate px-4 py-3 text-center text-[#4B5563]',
  tableCellStrong: 'truncate px-4 py-3 text-center font-medium text-[#111111]',
  tableCellAmount:
    'whitespace-nowrap px-4 py-3 text-center font-semibold tabular-nums text-[#111111]',
  tableCellBadge: 'px-4 py-3 text-center',
  tableCellActions: 'px-4 py-3 text-center',
  stateBox: APP_UI.stateBox,
  modalLabel: APP_UI.modalLabel,
  modalInput: APP_UI.modalInput,
  modalBtnCancel:
    'inline-flex h-11 sm:h-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111] disabled:cursor-not-allowed disabled:opacity-50',
  modalBtnPrimary:
    'inline-flex h-11 sm:h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-xs font-medium text-white transition-colors hover:bg-[#262626] disabled:cursor-not-allowed disabled:opacity-50',
  rowBtn: APP_UI.rowBtn,
}

export function formatTxnAccount(txn) {
  if (!txn?.accountName) return '—'
  return txn.relatedAccountName
    ? `${txn.accountName} → ${txn.relatedAccountName}`
    : txn.accountName
}
