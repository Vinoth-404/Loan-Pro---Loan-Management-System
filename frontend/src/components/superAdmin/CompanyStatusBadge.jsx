const STATUS_STYLES = {
  Active: 'border-[#111111] bg-[#111111] text-white',
  Suspended: 'border-[#D1D5DB] bg-[#F3F4F6] text-[#111111]',
  Archived: 'border-[#E5E7EB] bg-white text-[#6B7280]',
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
