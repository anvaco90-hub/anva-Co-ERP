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
