/**
 * Pure normalization, deduplication, and lookup utilities shared between
 * `contacts` (Unified Contacts Hub) and legacy `customers` / `vendors` tables.
 */

export function normalizeTaxId(taxId) {
  return String(taxId || '').replace(/[\s-]+/g, '').trim()
}

export function normalizeName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

export function getEntityDisplayName(row) {
  if (!row || typeof row !== 'object') return ''
  return String(
    row.business_name ||
      row.company_name ||
      row.customer_name ||
      row.vendor_name ||
      row.contact_person_name ||
      row.contact_person ||
      ''
  ).trim()
}

export function isJuristicName(name) {
  return /บริษัท|บจก|หจก|ห้างหุ้นส่วน|จำกัด|มหาชน/i.test(String(name || ''))
}

/** Form told by the first digit of a 13-digit tax ID; '' when it cannot tell. */
function whtFormOfTaxId(taxId) {
  const tax = normalizeTaxId(taxId)
  if (!/^\d{13}$/.test(tax) || /^0+$/.test(tax) || tax[0] === '9') return ''
  return tax[0] === '0' ? 'WHT_53' : 'WHT_3'
}

/** Warning when the chosen form disagrees with the payee's tax ID; '' when they agree or the ID cannot tell. */
export function whtFormWarning(form, taxId) {
  const expected = whtFormOfTaxId(taxId)
  const kind = { WHT_3: 'WHT_3', WHT_3K: 'WHT_3', WHT_53: 'WHT_53' }[form] // ภ.ง.ด.1 and 2 do not depend on the ID
  if (!kind || !expected || kind === expected) return ''
  return expected === 'WHT_53'
    ? 'เลขผู้เสียภาษีขึ้นต้นด้วย 0 เป็นเลขนิติบุคคล ปกติใช้ ภ.ง.ด.53'
    : `เลขผู้เสียภาษีขึ้นต้นด้วย ${normalizeTaxId(taxId)[0]} เป็นเลขบุคคลธรรมดา ปกติใช้ ภ.ง.ด.3`
}

/** Same check for the register: the chosen entity type against the tax ID. */
export function entityTypeWarning(entityType, taxId) {
  const form = whtFormOfTaxId(taxId)
  if (!form || (form === 'WHT_53') === (entityType === 'corporate')) return ''
  return form === 'WHT_53'
    ? 'เลขขึ้นต้นด้วย 0 เป็นเลขนิติบุคคล แต่เลือกประเภทบุคคลธรรมดา'
    : `เลขขึ้นต้นด้วย ${normalizeTaxId(taxId)[0]} เป็นเลขบุคคลธรรมดา แต่เลือกประเภทนิติบุคคล`
}

/**
 * ภ.ง.ด. form of a payee: 'WHT_53' (juristic) | 'WHT_3' (person). Order: tax ID, name, then the register.
 * The register comes last: migration 029 stored every old vendor as 'corporate'.
 */
export function whtFormOf({ name = '', taxId = '', entityType = '' } = {}) {
  const byTaxId = whtFormOfTaxId(taxId)
  if (byTaxId) return byTaxId
  const n = String(name || '').trim()
  if (isJuristicName(n) || /\bcorp|\bco\.,?\s*ltd|\bltd\b|\binc\b/i.test(n)) return 'WHT_53'
  if (/^(นาย|นาง|น\.\s*ส\.)/.test(n)) return 'WHT_3'
  return entityType === 'corporate' ? 'WHT_53' : 'WHT_3'
}

export function buildMatchKeys(row) {
  const keys = []
  const tax = normalizeTaxId(row?.tax_id)
  if (tax.length >= 10 && !/^0+$/.test(tax)) {
    keys.push(`tax:${tax}`)
  }
  const name = normalizeName(getEntityDisplayName(row))
  if (name) {
    keys.push(`name:${name}`)
  }
  return keys
}

/**
 * Merge rows from `contacts` and legacy `customers` or `vendors` into one deduplicated list.
 * - Prefers legacy UUID for `id` when a matching legacy row exists so PostgreSQL foreign keys
 *   (`purchase_orders.vendor_id`, `expenses.vendor_id`, `quotations.customer_id`) work directly.
 * - Exposes `contactId` and `legacyId` so callers can populate dual FK columns (`contact_id` + `customer_id`).
 * - Respects `is_active === false` on unified contacts so deactivated records don't leak from legacy rows.
 *
 * @param {Array} contactRows
 * @param {Array} legacyRows
 * @param {'customer'|'vendor'} role
 * @param {{ includeInactive?: boolean }} [options]
 */
export function mergeUnifiedEntities(contactRows = [], legacyRows = [], role = 'customer', options = {}) {
  const { includeInactive = false } = options
  const isCustomer = role === 'customer'

  const inactiveKeys = new Set()
  const filteredContacts = []

  for (const c of contactRows || []) {
    if (!c) continue
    const matchesRole = isCustomer
      ? Boolean(c.is_customer || c.contact_type === 'customer' || c.contact_type === 'both')
      : Boolean(c.is_vendor || c.contact_type === 'vendor' || c.contact_type === 'both')
    if (!matchesRole) continue

    if (c.is_active === false) {
      if (!includeInactive) {
        for (const k of buildMatchKeys(c)) inactiveKeys.add(k)
        continue
      }
    }
    filteredContacts.push(c)
  }

  const legacyByKey = new Map()
  const usedLegacyIds = new Set()

  for (const leg of legacyRows || []) {
    if (!leg) continue
    for (const key of buildMatchKeys(leg)) {
      if (!legacyByKey.has(key)) {
        legacyByKey.set(key, leg)
      }
    }
  }

  const unified = []
  const seenKeys = new Set()

  // Pair by name first for every contact, then by tax ID: branches share one tax ID, so pairing by
  // tax ID first could hand a contact the legacy row of another branch.
  const legacyByContact = new Map()
  for (const prefix of ['name:', 'tax:']) {
    for (const c of filteredContacts) {
      if (legacyByContact.has(c)) continue
      const hit = legacyByKey.get(buildMatchKeys(c).find((k) => k.startsWith(prefix)))
      if (!hit || usedLegacyIds.has(hit.id)) continue
      usedLegacyIds.add(hit.id)
      legacyByContact.set(c, hit)
    }
  }

  for (const c of filteredContacts) {
    const leg = legacyByContact.get(c) || null

    const displayName =
      getEntityDisplayName(c) || getEntityDisplayName(leg) || 'ไม่ระบุชื่อ'
    const dedupeKey = `name:${normalizeName(displayName)}|tax:${normalizeTaxId(c.tax_id || leg?.tax_id)}`
    if (seenKeys.has(dedupeKey)) continue
    seenKeys.add(dedupeKey)

    const resolvedId = leg?.id || c.id
    const resolvedCode =
      c.contact_code ||
      (isCustomer ? leg?.customer_code : leg?.vendor_code) ||
      (isCustomer ? 'CUST' : 'VEND')
    const resolvedAddress =
      c.registered_address || c.address || leg?.address || ''
    const resolvedPhone = c.office_phone || c.phone || leg?.phone || ''
    const resolvedContactPerson =
      c.contact_person_name || c.contact_person || leg?.contact_person || ''
    const resolvedTaxId = c.tax_id || leg?.tax_id || ''
    const resolvedEmail = c.email || leg?.email || ''

    unified.push({
      id: resolvedId,
      contactId: c.id,
      legacyId: leg?.id || null,
      legacyCustomerId: isCustomer ? leg?.id || null : null,
      legacyVendorId: !isCustomer ? leg?.id || null : null,
      isContactOnly: !leg,
      isLegacyOnly: false,
      source: leg ? 'synced' : 'contacts',
      code: resolvedCode,
      name: displayName,
      company_name: displayName,
      business_name: displayName,
      customer_code: resolvedCode,
      customer_name: displayName,
      vendor_code: resolvedCode,
      vendor_name: displayName,
      tax_id: resolvedTaxId,
      entity_type: c.entity_type || null,
      branch_type: c.branch_type || leg?.branch_type || 'สำนักงานใหญ่',
      branch_code: c.branch_code || leg?.branch_no || '00000',
      branch_no: c.branch_code || leg?.branch_no || '00000',
      address: resolvedAddress,
      shipping_address: c.shipping_address || resolvedAddress,
      postal_code: c.postal_code || leg?.postal_code || '',
      phone: resolvedPhone,
      email: resolvedEmail,
      contact_person: resolvedContactPerson,
      credit_days: Number(c.credit_days ?? 30),
      bank_name: c.bank_name || '',
      bank_account_no: c.bank_account_no || '',
      bank_account_name: c.bank_account_name || '',
      promptpay_no: c.promptpay_no || '',
      is_active: c.is_active !== false,
      created_at: c.created_at || leg?.created_at || '',
    })
  }

  for (const leg of legacyRows || []) {
    if (!leg || usedLegacyIds.has(leg.id)) continue
    if (!includeInactive && buildMatchKeys(leg).some((k) => inactiveKeys.has(k))) continue

    const displayName = getEntityDisplayName(leg)
    if (!displayName) continue

    const dedupeKey = `name:${normalizeName(displayName)}|tax:${normalizeTaxId(leg.tax_id)}`
    if (seenKeys.has(dedupeKey)) continue
    seenKeys.add(dedupeKey)

    const resolvedCode =
      (isCustomer ? leg.customer_code : leg.vendor_code) ||
      (isCustomer ? 'CUST' : 'VEND')

    unified.push({
      id: leg.id,
      contactId: null,
      legacyId: leg.id,
      legacyCustomerId: isCustomer ? leg.id : null,
      legacyVendorId: !isCustomer ? leg.id : null,
      isContactOnly: false,
      isLegacyOnly: true,
      source: isCustomer ? 'customers' : 'vendors',
      code: resolvedCode,
      name: displayName,
      company_name: displayName,
      business_name: displayName,
      customer_code: resolvedCode,
      customer_name: displayName,
      vendor_code: resolvedCode,
      vendor_name: displayName,
      tax_id: leg.tax_id || '',
      entity_type: null,
      branch_type: leg.branch_type || 'สำนักงานใหญ่',
      branch_code: leg.branch_no || '00000',
      branch_no: leg.branch_no || '00000',
      address: leg.address || '',
      shipping_address: leg.address || '',
      postal_code: leg.postal_code || '',
      phone: leg.phone || '',
      email: leg.email || '',
      contact_person: leg.contact_person || '',
      credit_days: 30,
      bank_name: '',
      bank_account_no: '',
      bank_account_name: '',
      promptpay_no: '',
      is_active: true,
      created_at: leg.created_at || '',
    })
  }

  // รายที่เพิ่มล่าสุดอยู่บนสุด วันที่เท่ากันเรียงตามชื่อ
  return unified.sort(
    (a, b) =>
      String(b.created_at).localeCompare(String(a.created_at)) ||
      a.name.localeCompare(b.name, 'th')
  )
}

/**
 * Build a Map resolving any known ID (`id`, `contactId`, `legacyId`) to the unified record.
 */
export function buildEntityLookupMap(entities = []) {
  const map = new Map()
  for (const item of entities || []) {
    if (!item) continue
    if (item.id) map.set(item.id, item)
    if (item.contactId) map.set(item.contactId, item)
    if (item.legacyId) map.set(item.legacyId, item)
  }
  return map
}

// แปลงผู้ขาย/คู่ค้าเป็นค่าฟิลด์ผู้ขายที่ฟอร์มบัญชีใช้ร่วมกัน (ชื่อ ที่อยู่ รหัสไปรษณีย์ เลขผู้เสียภาษี สาขา)
export function vendorFormFields(v) {
  return {
    name: v?.name || v?.vendor_name || '',
    address: v?.address || '',
    postalCode: v?.postal_code || '',
    taxId: (v?.tax_id || '').replace(/\D/g, '').slice(0, 13),
    branchNo: v?.branch_no || '00000',
  }
}

// ข้อมูลลูกค้าที่แสดงในฟอร์มเอกสาร; ไม่พบในทะเบียน (ลูกค้าใหม่) = ช่องว่างทั้งหมด ไม่ให้ค่าของรายก่อนค้าง
export function customerFormFields(c) {
  const branchNo = c?.branch_no || '00000'
  return {
    address: c?.address || '',
    postalCode: c?.postal_code || '',
    taxId: c?.tax_id || '',
    branch: branchNo === '00000' ? 'สำนักงานใหญ่' : `สาขาที่ ${branchNo}`,
  }
}

export function findCustomerByName(customers, name) {
  const key = normalizeName(name)
  return key ? (customers || []).find((c) => normalizeName(c.customer_name) === key) || null : null
}

/**
 * Contact with the same tax ID that clashes with the one being saved: same branch (a duplicate) or
 * same name (document pickers select by name, so two branches need different names). Else null.
 */
export function findTaxIdConflict(contacts, { id, tax_id, branch_code, business_name }) {
  const tax = normalizeTaxId(tax_id)
  if (!tax || /^0+$/.test(tax)) return null
  const row = (contacts || []).find(
    (c) =>
      c.id !== id &&
      normalizeTaxId(c.tax_id) === tax &&
      ((c.branch_code || '00000') === (branch_code || '00000') ||
        normalizeName(getEntityDisplayName(c)) === normalizeName(business_name))
  )
  if (!row) return null
  return { row, sameBranch: (row.branch_code || '00000') === (branch_code || '00000') }
}

/** ช่องที่ต้องมีเพื่อออกใบเสนอราคา/ใบกำกับภาษี คืน { ช่อง: ข้อความ } ว่าง = ครบ */
export function requiredCustomerErrors({ address, postalCode, taxId, juristic, foreign = false }) {
  const errors = {}
  if (!String(address || '').trim()) errors.address = 'กรุณากรอกที่อยู่'
  if (foreign) return errors
  if (!/^\d{5}$/.test(String(postalCode || '').trim())) errors.postalCode = 'กรุณากรอกรหัสไปรษณีย์ 5 หลัก'
  const tax = normalizeTaxId(taxId)
  if (juristic && !tax) errors.taxId = 'นิติบุคคลต้องมีเลขผู้เสียภาษี'
  else if (tax && !/^\d{13}$/.test(tax)) errors.taxId = 'เลขผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก'
  return errors
}

/** ตรวจแถวใน `contacts` (รวมเบอร์โทร) */
export function requiredContactErrors(c) {
  const errors = requiredCustomerErrors({
    address: c?.registered_address || c?.address,
    postalCode: c?.postal_code,
    taxId: c?.tax_id,
    juristic: (c?.entity_type || 'corporate') === 'corporate',
    foreign: c?.location_type === 'international',
  })
  if (![c?.contact_person_mobile, c?.office_phone, c?.phone].some((p) => String(p || '').trim())) {
    errors.phone = 'กรุณากรอกเบอร์มือถือหรือเบอร์สำนักงานอย่างน้อย 1 เบอร์'
  }
  if (c?.location_type !== 'international') {
    // ตรวจเฉพาะเบอร์ที่สั้นไป: เบอร์เก่าที่มีเลขต่อ (ต่อ 12) ยาวเกินได้
    const digits = (v) => String(v || '').replace(/\D/g, '').length
    if (String(c?.contact_person_mobile || '').trim() && digits(c.contact_person_mobile) < 10) {
      errors.phone = 'เบอร์มือถือต้องมี 10 หลัก'
    }
    if (String(c?.office_phone || '').trim() && digits(c.office_phone) < 9) {
      errors.officePhone = 'เบอร์สำนักงานต้องมี 9-10 หลัก'
    }
  }
  return errors
}

const contactDocFields = (c) => {
  const f = customerFormFields({ ...c, address: c?.registered_address || c?.address, branch_no: c?.branch_code })
  return {
    customer_name: getEntityDisplayName(c),
    customer_address: f.address,
    customer_postal_code: f.postalCode,
    customer_tax_id: f.taxId,
    customer_branch: f.branch,
  }
}

/**
 * Customer columns a draft quotation should take after its contact was edited. A value typed only on
 * that quotation (different from the old contact) is kept. A draft linked by id that still carries a
 * name from an earlier rename is stale as a whole, so it takes every field. Null when the draft is not
 * this customer's or nothing changes.
 */
export function draftCustomerPatch(quotation, before, after, customerId) {
  const old = contactDocFields(before)
  const next = contactDocFields(after)
  if (quotation.customer_id && customerId && quotation.customer_id !== customerId) return null
  const stale = normalizeName(quotation.customer_name) !== normalizeName(old.customer_name)
  if (stale && !(customerId && quotation.customer_id === customerId)) return null
  const patch = {}
  for (const key of Object.keys(next)) {
    const current = String(quotation[key] || '').trim()
    if (!stale && key !== 'customer_name' && current && current !== old[key].trim()) continue
    if (next[key].trim() && current !== next[key].trim()) patch[key] = next[key].trim()
  }
  return Object.keys(patch).length ? patch : null
}

/**
 * A quotation whose customer name is no longer in the registry: { customer } with the current row
 * (linked id first, then a tax ID only one customer has), or { customer: null } when none is found.
 * Null when the name is still there. Pass customers including inactive ones.
 */
export function findRenamedCustomer(customers, quotation) {
  if (!customers?.length || !normalizeName(quotation?.customer_name)) return null
  if (findCustomerByName(customers, quotation.customer_name)) return null
  const linked = findCustomerById(customers, quotation.customer_id)
  if (linked) return { customer: linked }
  const tax = normalizeTaxId(quotation.customer_tax_id)
  const sameTax = tax && !/^0+$/.test(tax) ? customers.filter((c) => normalizeTaxId(c.tax_id) === tax) : []
  return { customer: sameTax.length === 1 ? sameTax[0] : null }
}

/** Customer columns of a quotation taken from a unified customer row; blanks are left out. */
export function quotationCustomerPatch(customer) {
  const f = customerFormFields(customer)
  return Object.fromEntries(
    Object.entries({
      customer_name: customer.customer_name,
      customer_address: f.address,
      customer_postal_code: f.postalCode,
      customer_tax_id: f.taxId,
      customer_branch: f.branch,
    }).filter(([, v]) => String(v || '').trim())
  )
}

/** Customer a saved document is linked to, by any known id, even after the customer was renamed. */
export function findCustomerById(customers, id) {
  return (id && (customers || []).find((c) => [c.id, c.legacyId, c.contactId].includes(id))) || null
}
