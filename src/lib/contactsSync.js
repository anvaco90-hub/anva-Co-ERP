import { supabase as defaultSupabase, fetchAll } from './supabase.js'
import {
  normalizeTaxId,
  normalizeName,
  getEntityDisplayName,
  isJuristicName,
  buildMatchKeys,
  mergeUnifiedEntities,
  buildEntityLookupMap,
} from './contactsUtils.js'

export {
  normalizeTaxId,
  normalizeName,
  getEntityDisplayName,
  isJuristicName,
  buildMatchKeys,
  mergeUnifiedEntities,
  buildEntityLookupMap,
}

/** A register that cannot be read stops here: read as empty, a known customer or vendor would look new. */
const throwReadError = (...results) => {
  const error = results.find((r) => r.error)?.error
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
}

/**
 * Fetch merged, deduplicated customers from both `contacts` and `customers`.
 */
export async function fetchUnifiedCustomers(options = {}, client = defaultSupabase) {
  const [contactsRes, customersRes] = await Promise.all([
    fetchAll(() => client.from('contacts').select('*').order('company_name')),
    fetchAll(() => client.from('customers').select('*').order('customer_name')),
  ])

  throwReadError(contactsRes, customersRes)
  return mergeUnifiedEntities(contactsRes.data || [], customersRes.data || [], 'customer', options)
}

/**
 * Fetch merged, deduplicated vendors from both `contacts` and `vendors`.
 */
export async function fetchUnifiedVendors(options = {}, client = defaultSupabase) {
  const [contactsRes, vendorsRes] = await Promise.all([
    fetchAll(() => client.from('contacts').select('*').order('company_name')),
    fetchAll(() => client.from('vendors').select('*').order('vendor_code')),
  ])

  throwReadError(contactsRes, vendorsRes)
  return mergeUnifiedEntities(contactsRes.data || [], vendorsRes.data || [], 'vendor', options)
}

/** entity_type of the registered contact with this name; '' when unknown. For callers that hold only the vendors row. */
export async function fetchEntityType(name, client = defaultSupabase) {
  if (!String(name || '').trim()) return ''
  const { data } = await client.from('contacts').select('entity_type').eq('business_name', String(name).trim()).limit(1)
  return data?.[0]?.entity_type || ''
}

function generateAutoCode(prefix) {
  return `${prefix}-${Date.now().toString().slice(-4)}${Math.floor(Math.random() * 90 + 10)}`
}

async function findExistingRowByTaxOrName(client, table, nameColumn, name, taxId, previousName = '') {
  const { data: rows, error } = await fetchAll(() => client.from(table).select('*'))
  if (error) throw error // read as "not found" it would add the same company a second time
  if (!Array.isArray(rows)) return null

  const normTax = normalizeTaxId(taxId)
  const normName = normalizeName(name)
  const normPrev = normalizeName(previousName)

  if (normName) {
    const nameMatch = rows.find(
      (r) => normalizeName(r[nameColumn] || getEntityDisplayName(r)) === normName
    )
    if (nameMatch) return nameMatch
  }

  if (normPrev) {
    const prevMatch = rows.find(
      (r) => normalizeName(r[nameColumn] || getEntityDisplayName(r)) === normPrev
    )
    if (prevMatch) return prevMatch
  }

  // Same tax ID under another name (another branch, or a duplicate entry) is a separate record:
  // returning it would make the caller overwrite that record's name. Only a nameless row is reused.
  if (normTax.length >= 10 && !/^0+$/.test(normTax)) {
    const taxMatch = rows.find(
      (r) => normalizeTaxId(r.tax_id) === normTax && !normalizeName(r[nameColumn] || getEntityDisplayName(r))
    )
    if (taxMatch) return taxMatch
  }

  return null
}

/**
 * Sync a contact saved in Contacts Hub into legacy `customers` and/or `vendors` tables
 * so every Purchasing, Project, Quotation, Expense, AR and AP screen stays up to date.
 */
export async function syncContactToLegacyTables(contactRow, options = {}, client = defaultSupabase) {
  // linkOnly: the caller just needs an id, so a row that already exists is returned untouched
  const { previousName = '', linkOnly = false } = options
  const warnings = []
  let customerId = null
  let vendorId = null

  if (!contactRow) return { customerId, vendorId, warnings }

  const name = getEntityDisplayName(contactRow)
  if (!name) return { customerId, vendorId, warnings }

  const isCustomer = Boolean(
    contactRow.is_customer ||
      contactRow.contact_type === 'customer' ||
      contactRow.contact_type === 'both'
  )
  const isVendor = Boolean(
    contactRow.is_vendor ||
      contactRow.contact_type === 'vendor' ||
      contactRow.contact_type === 'both'
  )

  const phone = contactRow.office_phone || contactRow.phone || null
  const address = contactRow.registered_address || contactRow.address || null
  const contactPerson = contactRow.contact_person_name || contactRow.contact_person || null
  const taxId = contactRow.tax_id || null

  if (isCustomer) {
    try {
      const existing = await findExistingRowByTaxOrName(
        client,
        'customers',
        'customer_name',
        name,
        taxId,
        previousName
      )
      const custPayload = {
        customer_name: name,
        tax_id: taxId,
        branch_type: contactRow.branch_type || 'สำนักงานใหญ่',
        branch_no: contactRow.branch_code || '00000',
        address,
        postal_code: contactRow.postal_code || null,
        contact_person: contactPerson,
        phone,
        email: contactRow.email || null,
      }

      if (existing && linkOnly) {
        customerId = existing.id
      } else if (existing) {
        const { error } = await client
          .from('customers')
          .update(custPayload)
          .eq('id', existing.id)
        if (error) warnings.push(`customer update: ${error.message}`)
        customerId = existing.id
      } else {
        const code = contactRow.contact_code || generateAutoCode('CUST')
        let { data, error } = await client
          .from('customers')
          .insert([{ customer_code: code, ...custPayload }])
          .select('id')
          .single()

        if (error && /duplicate|unique/i.test(error.message || '')) {
          ;({ data, error } = await client
            .from('customers')
            .insert([{ customer_code: generateAutoCode('CUST'), ...custPayload }])
            .select('id')
            .single())
        }
        if (error) warnings.push(`customer insert: ${error.message}`)
        else customerId = data?.id || null
      }
    } catch (err) {
      warnings.push(`customer sync: ${err.message}`)
    }
  }

  if (isVendor) {
    try {
      const existing = await findExistingRowByTaxOrName(
        client,
        'vendors',
        'vendor_name',
        name,
        taxId,
        previousName
      )
      const vendorPayload = {
        vendor_name: name,
        contact_person: contactPerson,
        phone,
        tax_id: taxId,
        address,
      }

      if (existing && linkOnly) {
        vendorId = existing.id
      } else if (existing) {
        const { error } = await client
          .from('vendors')
          .update(vendorPayload)
          .eq('id', existing.id)
        if (error) warnings.push(`vendor update: ${error.message}`)
        vendorId = existing.id
      } else {
        const code = contactRow.contact_code || generateAutoCode('VEND')
        let { data, error } = await client
          .from('vendors')
          .insert([{ vendor_code: code, ...vendorPayload }])
          .select('id')
          .single()

        if (error && /duplicate|unique/i.test(error.message || '')) {
          ;({ data, error } = await client
            .from('vendors')
            .insert([{ vendor_code: generateAutoCode('VEND'), ...vendorPayload }])
            .select('id')
            .single())
        }
        if (error) warnings.push(`vendor insert: ${error.message}`)
        else vendorId = data?.id || null
      }
    } catch (err) {
      warnings.push(`vendor sync: ${err.message}`)
    }
  }

  return { customerId, vendorId, warnings }
}

/**
 * Sync a record saved in legacy `vendors` or `customers` (e.g. Vendors page or PO custom vendor)
 * back into the unified `contacts` table.
 */
export async function upsertUnifiedContactFromLegacy(
  { role = 'vendor', record = {}, previousName = '', linkOnly = false },
  client = defaultSupabase
) {
  const name = getEntityDisplayName(record)
  if (!name) return null

  const isVendor = role === 'vendor'
  const isCustomer = role === 'customer'

  try {
    const existing = await findExistingRowByTaxOrName(
      client,
      'contacts',
      'business_name',
      name,
      record.tax_id,
      previousName
    )

    if (existing) {
      const mergedIsCust = Boolean(existing.is_customer || isCustomer)
      const mergedIsVend = Boolean(existing.is_vendor || isVendor)
      const contactType =
        mergedIsCust && mergedIsVend ? 'both' : mergedIsCust ? 'customer' : 'vendor'

      // linkOnly: only add the role and fill blanks; a blank in `record` never wipes a stored value
      const pick = (next, stored) => (linkOnly ? stored || next : next || stored) || null
      const savedName = (linkOnly && getEntityDisplayName(existing)) || name
      const updatePayload = {
        business_name: savedName,
        company_name: savedName,
        contact_type: contactType,
        is_customer: mergedIsCust,
        is_vendor: mergedIsVend,
        tax_id: pick(record.tax_id, existing.tax_id),
        registered_address: pick(record.address, existing.registered_address),
        address: pick(record.address, existing.address),
        office_phone: pick(record.phone, existing.office_phone),
        phone: pick(record.phone, existing.phone),
        contact_person_name: pick(record.contact_person, existing.contact_person_name),
        contact_person: pick(record.contact_person, existing.contact_person),
        email: pick(record.email, existing.email),
      }

      const { data, error } = await client
        .from('contacts')
        .update(updatePayload)
        .eq('id', existing.id)
        .select('id')
        .single()

      return error ? existing.id : data?.id || existing.id
    }

    const code =
      record.vendor_code ||
      record.customer_code ||
      record.contact_code ||
      generateAutoCode(isVendor ? 'VEND' : 'CUST')

    const insertPayload = {
      contact_code: code,
      contact_type: role,
      entity_type: isJuristicName(name) ? 'corporate' : 'individual',
      is_customer: isCustomer,
      is_vendor: isVendor,
      business_name: name,
      company_name: name,
      tax_id: record.tax_id || null,
      branch_type: record.branch_type || 'สำนักงานใหญ่',
      branch_code: record.branch_no || record.branch_code || '00000',
      registered_address: record.address || null,
      address: record.address || null,
      postal_code: record.postal_code || null,
      office_phone: record.phone || null,
      phone: record.phone || null,
      contact_person_name: record.contact_person || null,
      contact_person: record.contact_person || null,
      email: record.email || null,
      is_active: true,
    }

    let { data, error } = await client
      .from('contacts')
      .insert([insertPayload])
      .select('id')
      .single()

    if (error && /duplicate|unique/i.test(error.message || '')) {
      ;({ data, error } = await client
        .from('contacts')
        .insert([{ ...insertPayload, contact_code: generateAutoCode(isVendor ? 'VEND' : 'CUST') }])
        .select('id')
        .single())
    }

    return error ? null : data?.id || null
  } catch (err) {
    console.warn('upsertUnifiedContactFromLegacy fallback:', err)
    return null
  }
}

/**
 * Guarantee a valid `vendors.id` UUID for tables with a strict FK to `vendors(id)`
 * (such as `purchase_orders.vendor_id` and `expenses.vendor_id`), even if the vendor
 * originally existed only in `contacts`.
 */
export async function ensureLegacyVendorId(vendorEntry, client = defaultSupabase) {
  if (!vendorEntry) return null

  if (typeof vendorEntry === 'object' && vendorEntry.legacyVendorId) {
    return vendorEntry.legacyVendorId
  }

  let candidate = typeof vendorEntry === 'object' ? vendorEntry : null
  const candidateId = typeof vendorEntry === 'string' ? vendorEntry : vendorEntry?.id

  if (candidateId) {
    const { data: existingLegacy, error: legacyErr } = await client
      .from('vendors')
      .select('id')
      .eq('id', candidateId)
      .maybeSingle()
    if (legacyErr) throw legacyErr
    if (existingLegacy?.id) return existingLegacy.id

    if (!candidate) {
      const { data: cnt, error: cntErr } = await client
        .from('contacts')
        .select('*')
        .eq('id', candidateId)
        .maybeSingle()
      if (cntErr) throw cntErr
      candidate = cnt || null
    }
  }

  if (!candidate) return null

  const { vendorId, warnings } = await syncContactToLegacyTables(
    { ...candidate, is_vendor: true },
    { linkOnly: true },
    client
  )
  if (!vendorId && warnings.length) throw new Error(`เชื่อมผู้ขายกับทะเบียนไม่สำเร็จ: ${warnings.join(', ')}`)
  return vendorId
}

/**
 * Vendor typed by name on a form: reuse the one with the same name, otherwise create it.
 * Throws when the insert fails; never falls back to some other vendor.
 */
export async function resolveTypedVendor(payload, vendors = [], client = defaultSupabase) {
  const key = String(payload.vendor_name || '').trim().toLowerCase()
  const match = vendors.find((v) => String(v.vendor_name || '').trim().toLowerCase() === key)
  if (match) return { vendorId: await ensureLegacyVendorId(match, client) || match.id, created: null }
  let row = payload
  let failure = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await client.from('vendors').insert(row).select().single()
    if (!error && data) return { vendorId: data.id, created: data }
    failure = error?.message || 'ไม่ได้รับข้อมูลกลับ'
    if (!/duplicate|unique/i.test(failure)) break
    row = { ...row, vendor_code: `VEND-${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}` }
  }
  throw new Error(`เพิ่มผู้ขาย "${payload.vendor_name}" ไม่สำเร็จ: ${failure}`)
}

/**
 * Guarantee a valid `customers.id` UUID for tables with a FK to `customers(id)`
 * (`sales_invoices.customer_id`, `quotations.customer_id`), even if created only in `contacts`.
 */
export async function ensureLegacyCustomerId(customerEntry, client = defaultSupabase) {
  if (!customerEntry) return null

  if (typeof customerEntry === 'object' && customerEntry.legacyCustomerId) {
    return customerEntry.legacyCustomerId
  }

  let candidate = typeof customerEntry === 'object' ? customerEntry : null
  const candidateId = typeof customerEntry === 'string' ? customerEntry : customerEntry?.id

  if (candidateId) {
    const { data: existingLegacy, error: legacyErr } = await client
      .from('customers')
      .select('id')
      .eq('id', candidateId)
      .maybeSingle()
    if (legacyErr) throw legacyErr
    if (existingLegacy?.id) return existingLegacy.id

    if (!candidate) {
      const { data: cnt, error: cntErr } = await client
        .from('contacts')
        .select('*')
        .eq('id', candidateId)
        .maybeSingle()
      if (cntErr) throw cntErr
      candidate = cnt || null
    }
  }

  if (!candidate) return null

  const { customerId, warnings } = await syncContactToLegacyTables(
    { ...candidate, is_customer: true },
    { linkOnly: true },
    client
  )
  if (!customerId && warnings.length) throw new Error(`เชื่อมลูกค้ากับทะเบียนไม่สำเร็จ: ${warnings.join(', ')}`)
  return customerId
}

/**
 * Guarantee a `contacts.id` UUID for dual-linked tables like `sales_invoices.contact_id`.
 */
export async function ensureContactIdForEntity(entry, role = 'customer', client = defaultSupabase) {
  if (!entry) return null
  if (typeof entry === 'object' && entry.contactId) return entry.contactId

  const candidateId = typeof entry === 'string' ? entry : entry?.id
  if (candidateId) {
    const { data: existingCnt } = await client
      .from('contacts')
      .select('id')
      .eq('id', candidateId)
      .maybeSingle()
    if (existingCnt?.id) return existingCnt.id
  }

  if (typeof entry === 'object') {
    return upsertUnifiedContactFromLegacy({ role, record: entry, linkOnly: true }, client)
  }
  return null
}

/**
 * Typed-in name from a SearchableSelect (`allowCustom`): reuse the master record with the
 * same name, otherwise create it (contacts + legacy customers/vendors row). Call on form SAVE,
 * never on select, so a cancelled form leaves no junk records. Returns the entity or null.
 */
async function ensureEntityByName(name, role, client, details = {}) {
  const clean = String(name || '').trim()
  if (!clean) return null
  const list = await (role === 'vendor' ? fetchUnifiedVendors({ includeInactive: true }, client) : fetchUnifiedCustomers({ includeInactive: true }, client))
  const key = normalizeName(clean)
  const byName = list.find((e) => normalizeName(getEntityDisplayName(e)) === key)
  // Same tax ID under another name is the same legal entity: link to it. Going on to "create" would
  // make the legacy sync match that tax ID and rename the existing record.
  const tax = normalizeTaxId(details.tax_id)
  const byTax = !byName && tax.length >= 10 && !/^0+$/.test(tax)
    ? list.find((e) => normalizeTaxId(e.tax_id) === tax)
    : null
  const found = byName || byTax
  // Branch label as typed on the form, e.g. 'สำนักงานใหญ่' or 'สาขาที่ 00002'.
  const branchNo = Number(String(details.branch || '').match(/\d+/)?.[0] || 0)
  const branchCode = String(branchNo).padStart(5, '0')
  const entity = found || {
    [role === 'vendor' ? 'vendor_name' : 'customer_name']: clean,
    address: String(details.address || '').trim() || null,
    tax_id: String(details.tax_id || '').trim() || null,
    postal_code: String(details.postal_code || '').trim() || null,
    branch_type: branchNo > 0 ? 'branch' : 'head_office',
    branch_code: branchCode,
    branch_no: branchCode,
  }
  const id = await (role === 'vendor' ? ensureLegacyVendorId(entity, client) : ensureLegacyCustomerId(entity, client))
  if (!id) return null
  // Contacts book reads `contacts` only; a legacy-only row never shows there.
  const contactId = entity.contactId || await upsertUnifiedContactFromLegacy({ role, record: entity, linkOnly: true }, client)
  return { ...entity, matchedByTax: Boolean(byTax), id, contactId, [role === 'vendor' ? 'legacyVendorId' : 'legacyCustomerId']: id }
}
/** `details` ({ address, tax_id, postal_code, branch }) is used only when the customer is new. */
export const ensureCustomerByName = (name, details = {}, client = defaultSupabase) => ensureEntityByName(name, 'customer', client, details || {})
export const ensureVendorByName = (name, client = defaultSupabase) => ensureEntityByName(name, 'vendor', client)
