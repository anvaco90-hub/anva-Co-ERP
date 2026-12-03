const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const PAY_STATUS_OPTIONS = [
  { value: 'รอดำเนินการ', label: 'รอดำเนินการ (รออนุมัติ)' },
  { value: 'อนุมัติแล้ว', label: 'อนุมัติแล้ว (รอโอน)' },
  { value: 'โอนจ่ายแล้ว', label: 'โอนจ่ายแล้ว' },
  { value: 'ยกเลิก', label: 'ยกเลิก' },
]

export function generatePayDocNo(dateStr = new Date().toISOString().slice(0, 10)) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || new Date().toISOString().slice(0, 7).replace('-', '')
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `PAY${ym}${rand}`
}

export function computePayBatchTotals(items = []) {
  let totalGross = 0
  let totalWht = 0
  let netAmount = 0
  for (const it of items) {
    const gross = Math.max(0, Number(it?.gross_amount) || 0)
    const wht = Math.max(0, Number(it?.wht_amount) || 0)
    const net = it?.net_amount !== undefined && it?.net_amount !== null
      ? Math.max(0, Number(it.net_amount) || 0)
      : round2(Math.max(0, gross - wht))
    totalGross += gross
    totalWht += wht
    netAmount += net
  }
  return {
    totalGross: round2(totalGross),
    totalWht: round2(totalWht),
    netAmount: round2(netAmount),
  }
}

export function buildBankTransferCsvRows(payDoc, items = []) {
  return items.map((it, idx) => ({
    ลำดับ: idx + 1,
    เลขที่ใบเตรียมจ่าย: payDoc?.pay_no || '',
    วันที่เตรียมจ่าย: payDoc?.pay_date || '',
    ผู้รับเงิน: it.vendor_name || payDoc?.recipient_name || '-',
    ธนาคารผู้รับ: it.bank_name || payDoc?.bank_name || '-',
    เลขที่บัญชี: it.bank_account_no || payDoc?.bank_account_no || '-',
    รายการ: it.description || '-',
    ยอดก่อนหักภาษี: round2(it.gross_amount),
    หัก_ณ_ที่จ่าย: round2(it.wht_amount),
    ยอดโอนสุทธิ: round2(it.net_amount),
  }))
}
