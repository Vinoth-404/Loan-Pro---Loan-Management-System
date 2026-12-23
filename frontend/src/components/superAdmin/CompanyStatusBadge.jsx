const STATUS_STYLES = {
  Active: 'border-[#111111] bg-[#111111] text-white',
  Suspended: 'border-[#D1D5DB] bg-[#F3F4F6] text-[#111111]',
  'Closure Requested': 'border-[#B45309] bg-[#FEF3C7] text-[#92400E]',
  Closed: 'border-[#4B5563] bg-[#E5E7EB] text-[#1F2937]',
  'Permanently Deleted': 'border-[#991B1B] bg-[#FEE2E2] text-[#991B1B]',
}

export default function CompanyStatusBadge({ status = 'Active' }) {
  const style = STATUS_STYLES[status] || STATUS_STYLES.Active
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${style}`}
    >
      {status}
    </span>
  )
}
