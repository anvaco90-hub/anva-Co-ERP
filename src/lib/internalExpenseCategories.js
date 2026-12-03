import { supabase } from './supabase'

export const DEFAULT_INTERNAL_CATEGORIES = [
  {
    key: 'utilities',
    label: 'สาธารณูปโภค (น้ำ/ไฟ/เน็ต)',
    accountCode: '5230-01',
    keywords: ['น้ำประปา', 'ค่าน้ำ', 'ไฟฟ้า', 'ค่าไฟ', 'อินเทอร์เน็ต', 'โทรศัพท์', 'เน็ต'],
    isDefault: true,
  },
  {
    key: 'repair',
    label: 'ซ่อมแซมและบำรุงรักษา',
    accountCode: '5260-01',
    keywords: ['ซ่อม', 'บำรุง', 'อะไหล่'],
    isDefault: true,
  },
  {
    key: 'travel',
    label: 'น้ำมันและค่าเดินทาง',
    accountCode: '5220-01',
    keywords: ['น้ำมัน', 'ทางด่วน', 'เดินทาง', 'ขนส่ง', 'ที่จอดรถ'],
    isDefault: true,
  },
  {
    key: 'office',
    label: 'วัสดุสำนักงานและเบ็ดเตล็ด',
    accountCode: '5270-01',
    keywords: ['สำนักงาน', 'กระดาษ', 'หมึก', 'เบ็ดเตล็ด', 'ทำความสะอาด'],
    isDefault: true,
  },
  {
    key: 'fees',
    label: 'ค่าธรรมเนียมและบริการ',
    accountCode: '5250-01',
    keywords: ['ธรรมเนียม', 'ที่ปรึกษา', 'บริการ', 'รับรอง', 'ประกัน'],
    isDefault: true,
  },
]

const STORAGE_KEY = 'anva_internal_expense_categories_v1'

export function loadInternalCategories() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_INTERNAL_CATEGORIES
    }
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_INTERNAL_CATEGORIES
    const custom = JSON.parse(raw)
    if (!Array.isArray(custom)) return DEFAULT_INTERNAL_CATEGORIES
    const validCustom = custom.filter((c) => c && c.key && c.label)
    return [...DEFAULT_INTERNAL_CATEGORIES, ...validCustom]
  } catch {
    return DEFAULT_INTERNAL_CATEGORIES
  }
}

export function saveCustomInternalCategories(allCategories) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    const customOnly = allCategories.filter((c) => !c.isDefault)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(customOnly))
  } catch {
    // ignore storage errors
  }
}

export function addInternalCategory({ label, accountCode = '5270-01' }) {
  const cleanLabel = String(label || '').trim()
  if (!cleanLabel) return loadInternalCategories()
  const current = loadInternalCategories()
  const existing = current.find((c) => c.label.toLowerCase() === cleanLabel.toLowerCase())
  if (existing) return current

  const newCat = {
    key: `custom_${Date.now()}`,
    label: cleanLabel,
    accountCode: accountCode || '5270-01',
    keywords: [cleanLabel.toLowerCase()],
    isDefault: false,
  }
  const updated = [...current, newCat]
  saveCustomInternalCategories(updated)
  return updated
}

export function removeInternalCategory(key) {
  const current = loadInternalCategories()
  const updated = current.filter((c) => c.isDefault || c.key !== key)
  saveCustomInternalCategories(updated)
  return updated
}

export function matchInternalCategoryKey(exp, categories = DEFAULT_INTERNAL_CATEGORIES) {
  if (!exp) return 'office'
  const catText = String(exp.expense_category || '').trim().toLowerCase()
  const desc = String(exp.description || '').toLowerCase()

  if (catText) {
    const exact = categories.find((c) => c.label.toLowerCase() === catText)
    if (exact) return exact.key
  }

  for (const c of categories) {
    if ((c.keywords || []).some((kw) => desc.includes(kw))) {
      return c.key
    }
  }

  const byAcc = categories.find((c) => c.accountCode === exp.account_code)
  if (byAcc) return byAcc.key

  return 'office'
}

/**
 * ซิงค์หมวดหมู่ที่สร้างเพิ่มจาก Supabase (ถ้ามีตาราง internal_expense_categories)
 * พร้อม fallback กลับไปใช้ localStorage อย่างปลอดภัย
 */
export async function syncInternalCategoriesFromDb(client = supabase) {
  try {
    if (typeof window !== 'undefined' && window.__anvaOpexCatMissing) {
      return loadInternalCategories()
    }
    const { data, error } = await client
      .from('internal_expense_categories')
      .select('id, label, account_code')
      .order('created_at', { ascending: true })

    if (error) {
      if (error.code === 'PGRST205' || error.status === 404) {
        if (typeof window !== 'undefined') window.__anvaOpexCatMissing = true
      }
      return loadInternalCategories()
    }

    const dbCustom = (data || []).map((row) => ({
      key: `db_${row.id}`,
      dbId: row.id,
      label: row.label,
      accountCode: row.account_code || '5270-01',
      keywords: [String(row.label || '').toLowerCase()],
      isDefault: false,
    }))
    const merged = [...DEFAULT_INTERNAL_CATEGORIES, ...dbCustom]
    saveCustomInternalCategories(merged)
    return merged
  } catch {
    return loadInternalCategories()
  }
}

export async function addInternalCategoryDb({ label, accountCode = '5270-01' }, client = supabase) {
  const localUpdated = addInternalCategory({ label, accountCode })
  try {
    if (typeof window !== 'undefined' && window.__anvaOpexCatMissing) return localUpdated
    const { data, error } = await client
      .from('internal_expense_categories')
      .insert({ label: String(label || '').trim(), account_code: accountCode || '5270-01' })
      .select('id, label, account_code')
      .single()

    if (!error && data) {
      return await syncInternalCategoriesFromDb(client)
    }
  } catch {
    // fallback to localUpdated
  }
  return localUpdated
}

export async function removeInternalCategoryDb(cat, client = supabase) {
  const key = typeof cat === 'string' ? cat : cat?.key
  const dbId = typeof cat === 'object' ? cat?.dbId : null
  const localUpdated = removeInternalCategory(key)
  try {
    if (dbId && !(typeof window !== 'undefined' && window.__anvaOpexCatMissing)) {
      await client.from('internal_expense_categories').delete().eq('id', dbId)
    }
  } catch {
    // ignore
  }
  return localUpdated
}

export const EXPENSE_ACCOUNTS = [
  { code: '5110-01', name: 'ต้นทุนวัสดุก่อสร้างและอุปกรณ์', category: 'Cost of Materials' },
  { code: '5120-01', name: 'ต้นทุนค่าแรงงานก่อสร้างและหน้างาน', category: 'Direct Labor Cost' },
  { code: '5130-01', name: 'ต้นทุนค่าจ้างผู้รับเหมาช่วง', category: 'Subcontractor Cost' },
  { code: '5140-01', name: 'ต้นทุนค่าเช่าเครื่องจักรและยานพาหนะโครงการ', category: 'Machinery Rental' },
  { code: '5210-01', name: 'เงินเดือนและค่าตอบแทนพนักงาน', category: 'Salaries & Benefits' },
  { code: '5220-01', name: 'ค่าน้ำมันเชื้อเพลิงและค่าเดินทาง (Fleet Card)', category: 'Fuel & Travel' },
  { code: '5230-01', name: 'ค่าสาธารณูปโภค ค่าโทรศัพท์ และอินเทอร์เน็ต', category: 'Utilities' },
  { code: '5260-01', name: 'ค่าซ่อมแซมและบำรุงรักษา (Repairs & Maintenance)', category: 'Repairs & Maintenance' },
  { code: '5270-01', name: 'ค่าวัสดุสำนักงานและค่าใช้จ่ายเบ็ดเตล็ดภายใน', category: 'Office & Misc' },
  { code: '5240-01', name: 'ค่าเสื่อมราคาและค่าตัดจำหน่าย', category: 'Depreciation' },
  { code: '5250-01', name: 'ค่าธรรมเนียมธนาคารและค่าที่ปรึกษา', category: 'Bank Charges & Fees' },
  { code: '1520-01', name: 'ยานพาหนะและเครื่องจักรกลหนัก (สินทรัพย์ถาวร)', category: 'Fixed Asset' },
  { code: '1510-01', name: 'อาคารสำนักงานและสโตร์ (สินทรัพย์ถาวร)', category: 'Fixed Asset' },
]
