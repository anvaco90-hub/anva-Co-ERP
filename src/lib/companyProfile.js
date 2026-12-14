// The stored profile (company_profile, migration 146). Printed documents read it from here.
export const normalizeTaxId = (v) => String(v || '').replace(/\D/g, '')
export const branchLabel = (code = '00000') => (code === '00000' ? 'สำนักงานใหญ่ (สาขา 00000)' : `สาขา ${code}`)

/** Header lines for print documents; empty when the field is not filled in. */
export const companyTaxLine = (c) => (c.taxId ? `เลขประจำตัวผู้เสียภาษีอากร: ${c.taxId} | ${c.branch}` : '')
export const companyAddressLine = (c) => [[c.address, c.postcode].filter(Boolean).join(' '), c.phone && `โทร. ${c.phone}`].filter(Boolean).join(' · ')

export function fromRow(row) {
  const code = row?.branch_code || '00000'
  return {
    name: row?.name || '',
    taxId: row?.tax_id || '',
    branchCode: code,
    branch: branchLabel(code),
    address: row?.address || '',
    postcode: row?.postcode || '',
    phone: row?.phone || '',
    signerName: row?.signer_name || '',
    signatureKey: row?.signature_key || null,
    stampKey: row?.stamp_key || null,
  }
}

export function validateCompanyProfile(v) {
  const errors = []
  if (!v.name?.trim()) errors.push('กรุณาระบุชื่อบริษัท')
  if (v.taxId?.trim() && normalizeTaxId(v.taxId).length !== 13) errors.push('เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก')
  if (!/^\d{5}$/.test(v.branchCode || '')) errors.push('รหัสสาขาต้องเป็นตัวเลข 5 หลัก (สำนักงานใหญ่ = 00000)')
  return errors
}

// supabase is imported inside the functions so this file stays importable under node --test
const db = async () => (await import('./supabase')).supabase
let cached = null

export function getCompanyProfile() {
  cached ||= (async () => {
    const { data, error } = await (await db()).from('company_profile').select('*').maybeSingle()
    if (error) throw error
    return fromRow(data)
  })().catch((err) => {
    cached = null
    throw err
  })
  return cached
}

export async function saveCompanyProfile(v) {
  const row = {
    id: true,
    name: v.name.trim(),
    tax_id: normalizeTaxId(v.taxId),
    branch_code: v.branchCode,
    address: v.address?.trim() || '',
    postcode: v.postcode?.trim() || '',
    phone: v.phone?.trim() || '',
    signer_name: v.signerName?.trim() || '',
    signature_key: v.signatureKey || null,
    stamp_key: v.stampKey || null,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await (await db()).from('company_profile').upsert(row).select('*').single()
  if (error) throw error
  cached = Promise.resolve(fromRow(data))
  return fromRow(data)
}
