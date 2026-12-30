export const NO_PAYMENT_ACCOUNTS_MSG = 'ยังไม่ได้ตั้งค่าบัญชีรับ-จ่ายเงิน (ไปที่ บัญชี > ตั้งค่าบัญชี)'

/** Split company_payment_accounts rows into bank/cash options; rows without a COA code are dropped. */
export function groupPaymentAccounts(rows) {
  const all = (rows || [])
    .filter((r) => r.account_code)
    .map((r) => ({ id: r.id, code: r.account_code, name: r.display_name, accountNo: r.account_no || null, kind: r.kind }))
  return { banks: all.filter((o) => o.kind === 'bank'), cash: all.filter((o) => o.kind === 'cash'), all }
}

export const paymentAccountLabel = (o) => (o.accountNo ? `${o.name} - ${o.accountNo} (${o.code})` : `${o.name} (${o.code})`)

export const accountNameByCode = (options, code) => (options || []).find((o) => o.code === code)?.name || code || '-'
