// รายการตั้งต้น 13 หัวข้อ จากชีตถอดแบบของบริษัท: [ชื่อรายการ, ยี่ห้อ, หน่วย, ราคาต่อหน่วย, การรับประกัน]
// มีการรับประกัน = รายละเอียดเป็น "รับประกัน ..." ตามใบตัวอย่าง (ใบพิมพ์ย้ายไปต่อท้ายบรรทัดจำนวน)
// "ค่าแรง (3 THB/W)" ในหัวข้อ 12 ไม่อยู่ที่นี่ เพราะส่วนค่าแรงของฟอร์มคำนวณจาก kWp ให้แล้ว ใส่ซ้ำยอดจะเบิ้ล
const DEFAULT_PRESETS = {
  'PV MODULE': [
    ['Longi 650', 'LONGi', 'Panel', 3550, '15/30 ปี'],
  ],
  'INVERTER & BATTERY': [
    ['S6-EH3P15K03-NV-YD-L', 'Solis', 'Unit', 57900, '25 ปี'],
    ['Solis-Battery lntelliHome-16kWh-OD', 'Solis', 'Unit', 68000, '10 ปี'],
  ],
  'OPTIMIZER': [
    ['AndSolar AMCP รุ่น 2:1', 'AndSolar', 'Unit', 2500, '25 ปี'],
  ],
  'GATE WAY': [
    ['AESS-001 Emergency Stop Switch', 'AndSolar', 'Unit', 2385],
    ['ADCU-M0 (10) - 10 String / 200 Modules', 'AndSolar', 'Unit', 4860],
  ],
  'PV MOUNTING STRUCTURE': [
    ['Rail 4.8m', 'MT', 'Unit', 450],
    ['L-Feet Matal Sheet ( สำหรับหลังคาลอนคู่ )', 'MT', 'Unit', 35],
    ['Rail splice kit', 'MT', 'Unit', 40],
    ['Ground Lug', 'MT', 'Unit', 14],
    ['Ground plate', 'MT', 'Unit', 40],
    ['Mid clamp', 'MT', 'Unit', 25],
    ['End clamp', 'MT', 'Unit', 25],
  ],
  'AC LV & MV': [
    ['THW 6 Sq.mm For ( AC Solar to Inverter )', 'Bangkok cable', 'Meter', 63],
    ['THW 6 Sq.mm For ( AC Solar to Tie-in Point )', 'Bangkok cable', 'Meter', 63],
    ['THW 6 Sq.mm For ( Back-up Port to ATS )', 'Bangkok cable', 'Meter', 63],
    ['CV 25 Sq.mm For ( CB Box ( Pea meter ) to ATS )', 'Bangkok cable', 'Meter', 189],
    ['CV 25 Sq.mm For ( ATS to MDB ( Customer ) )', 'Bangkok cable', 'Meter', 189],
  ],
  'DC Cable': [
    ['Solar Cable 6 Sq.mm. RED ( 2 String )', 'Bangkok cable', 'Meter', 35],
    ['Solar Cable 6 Sq.mm. BLACK ( 2 String )', 'Bangkok cable', 'Meter', 35],
    ['MC4', 'LONGi', 'Pcs', 85],
    ['แคล้มประกับ IMC 1"', 'Panasonic', 'Ea', 25],
    ['IMC 1"', 'Panasonic', 'Ea', 450],
    ['IMC Coupling 1"', 'Panasonic', 'Ea', 38.5],
    ['Connecter 1"', 'UNION', 'Ea', 89],
    ['flex กันน้ํา 1"', 'UNION', 'Meter', 135],
    ['BUSHING ZINC 1"', '', 'Pcs', 250],
    ['Pool box 4"*4" HDG', '', 'Ea', 789],
  ],
  'Electrical Unit': [
    ['End cap 100*100', 'INDOCHINA', 'Ea', 123],
    ['Wire way 100*100', 'INDOCHINA', 'Ea', 760],
    ['IMC Conduit 1-1/2"', 'Panasonic', 'Ea', 650],
    ['IMC Coupling 1-1/2"', 'Panasonic', 'Ea', 52],
    ['Connecter 1-1/2"', 'UNION', 'Ea', 145],
    ['flex กันน้ํา 1-1/2"', 'UNION', 'Meter', 145],
    ['IMC Conduit 1"', 'Panasonic', 'Ea', 420],
    ['IMC Coupling 1"', 'Panasonic', 'Ea', 74],
    ['Connecter 1"', 'UNION', 'Ea', 139],
    ['flex กันน้ํา 1"', 'UNION', 'Meter', 106],
  ],
  'Ground System': [
    ['PV Grounding : Cable THW 6 sqmm (G)', 'Bangkok cable', 'Meter', 47],
    ['THW (G) 10 Sq.mm', 'Bangkok cable', 'Meter', 120],
    ['Concrete Inspection Pit', 'Kumwell', 'Pcs', 1680],
    ['Ground Test Box', 'Kumwell', 'Pcs', 1850],
    ['Ground Rod 5/8" 3m พร้อมเกลียวต่อ', 'Kumwell', 'Pcs', 780],
    ['One Time 16', 'Kumwell', 'set', 260],
  ],
  'AC Solar Combiner': [
    ['ตู้ไฟกันน้ำ ไม่มีหลังคา กว้าง 300 ( Back-Up Box )', 'KJL', 'Unit', 772],
    ['ตู้ไฟกันน้ำ ไม่มีหลังคา กว้าง 400 ( AC Solar Box )', 'KJL', 'Unit', 1843],
    ['ตู้ไฟกันน้ำ ไม่มีหลังคา กว้าง 300 ( Battery Box )', 'KJL', 'Unit', 772],
    ['DC Cable 35 Sq.mm แดง', '', 'Meter', 260],
    ['DC Cable 35 Sq.mm ดำ', '', 'Meter', 260],
    ['DC MCB 200A For Battery', '', 'Unit', 1050],
    ['ATS 4Pole 63A', '', 'Unit', 2137.5],
    ['MCB 4 pole 16A', '', 'Unit', 936],
    ['MCCB 63A 3P', 'Mitsubishi', 'Unit', 2567],
    ['RCBO 20A 4Pole ( 300mA )', 'CNC', 'Unit', 750],
    ['AC SPD 4Pole 420Vac', 'FeeO', 'Unit', 821],
    ['DC MCB 800Vdc', 'FeeO', 'Unit', 665],
    ['DC SPD 800Vdc', 'FeeO', 'Unit', 849],
    ['Bar Ground ในตู้ 8 ช่อง', '', 'Unit', 65],
    ['Stopper', '', 'Unit', 25],
    ['รางปีกนก', '', 'Unit', 115],
    ['Wireduct กว้าง40 * สูง 60', '', 'Unit', 230],
    ['AC Fuse 3A', '', 'Unit', 48],
    ['White Lamp', '', 'Unit', 20],
    ['N Bar 100A 4ช่อง พร้อมลูกถ้วย', '', 'Unit', 285],
  ],
  'Comm': [
    ['Cat6 cable Outdoor', '', 'Meter', 8.39],
  ],
  'Cost': [
    ['ค่ายื่นขนานการไฟฟ้า', '', 'Job', 25000],
    ['ค่าเขียนแบบ + เซ็นแบบ ( สามัญ )', '', 'Job', 3500],
    ['น้ำมัน+เดินทาง+ที่พัก ( 1เดือน )', '', 'Job', 7000],
    ['ค่าเครนยกแผง', '', 'Job', 4500],
  ],
  'โครงสร้าง': [
    ['Adjustable Front/Rear Feet kit', 'MT', 'Unit', 285],
    ['ลูกปูน ขนาด 30*30*30 น้ำหนัก 65 KG.', '', 'Unit', 480],
  ],
}

/** ชื่อหมวดที่ไม่มีเลขนำหน้า: BOQ/ใบเสนอราคาเก่าบันทึกเป็น "1. PV MODULE" */
export const categoryName = (name) => String(name || '').trim().replace(/^\d{1,2}\.\s+/, '')

// ใบเสนอราคาส่งลูกค้าเรียงหัวข้อตามตัวอย่างของบริษัท: อุปกรณ์หลัก 5 อย่าง (แบตเตอรี่แยกจาก INVERTER & BATTERY) แล้วหัวข้อ BOQ ที่เหลือ
// 5 หัวข้อแรกแสดงรายการย่อย หัวข้ออื่นแสดงแค่ชื่อ ชื่อที่ซ้ำในลิสต์ไม่มีผล เพราะ indexOf เจอตัวแรกก่อน
const CUSTOMER_ORDER = ['PV MODULE', 'INVERTER', 'OPTIMIZER', 'GATE WAY', 'BATTERY', ...Object.keys(DEFAULT_PRESETS)].map((n) => n.toLowerCase())

/** หัวข้อบนใบส่งลูกค้า: บรรทัดใน INVERTER & BATTERY ที่ชื่อมี battery/แบต/kWh แยกไปหัวข้อ BATTERY ที่เหลือเป็น INVERTER */
export const customerHeading = (category, itemName) => {
  const name = categoryName(category)
  if (categoryKey(name) !== 'inverter & battery') return name
  return /batter|แบต|kwh/i.test(itemName || '') ? 'BATTERY' : 'INVERTER'
}

/** ลำดับหัวข้อบนใบส่งลูกค้า หัวข้อที่ไม่รู้จักต่อท้าย บรรทัดที่ไม่มีหัวข้ออยู่ท้ายสุด */
export const customerHeadingRank = (category) => {
  const i = CUSTOMER_ORDER.indexOf(categoryKey(category))
  return i >= 0 ? i : CUSTOMER_ORDER.length + (category ? 0 : 1)
}
export const showsCustomerDetail = (category) => customerHeadingRank(category) < 5

// ชื่อหัวข้อที่พิมพ์บนใบส่งลูกค้า ตามใบตัวอย่างของบริษัท หัวข้อที่ไม่อยู่ในนี้ใช้ชื่อเดิม
const CUSTOMER_LABELS = {
  'pv module': 'แผงโซล่าเซลล์',
  battery: 'ระบบแบตเตอรี่สำรอง (Battery)',
  'pv mounting structure': 'อุปกรณ์ โครงสร้างยึดแผง',
  'ac solar combiner': 'ตู้ DC-AC Combiner box',
  'โครงสร้าง': 'ชุดโครงสร้างยึดแผงโซล่าเซลล์',
}
export const customerHeadingLabel = (category) => CUSTOMER_LABELS[categoryKey(category)] || categoryName(category)

// บรรทัดใต้หัวข้อที่ไม่แสดงรายการย่อย ตามใบตัวอย่าง
const CUSTOMER_TAILS = {
  'pv mounting structure': 'จำนวน 1 ชุด [ รับประกัน 5 ปี ]',
  'ac solar combiner': 'จำนวน 1 Set [ รับประกัน 2 ปี ]',
}
export const customerHeadingTail = (category) => CUSTOMER_TAILS[categoryKey(category)] || 'จำนวน 1 งาน'

export const presetKey = (name) => String(name || '').trim().toLowerCase()
export const categoryKey = (name) => presetKey(categoryName(name))

/**
 * รวมรายการตั้งต้นกับแถวที่ผู้ใช้จำ/ลบไว้ (ตาราง boq_item_presets) แถวหลังทับแถวก่อน
 * แถวที่ item_name ว่าง = ตัวหัวข้อเอง
 * @returns {{name: string, items: {item_name, unit, unit_cost, description}[]}[]}
 */
export function buildPresets(rows = []) {
  const cats = new Map()
  const category = (name) => {
    const key = categoryKey(name)
    if (!cats.has(key)) cats.set(key, { name: categoryName(name), hidden: false, items: new Map() })
    return cats.get(key)
  }
  for (const [name, items] of Object.entries(DEFAULT_PRESETS)) {
    const cat = category(name)
    for (const [item_name, brand, unit, unit_cost, warranty] of items) {
      const description = warranty ? `รับประกัน ${warranty}` : brand ? `ยี่ห้อ: ${brand}` : ''
      cat.items.set(presetKey(item_name), { item_name, unit, unit_cost, description })
    }
  }
  for (const row of rows) {
    const cat = category(row.category)
    if (!row.item_name) {
      cat.hidden = Boolean(row.is_hidden)
      continue
    }
    const key = presetKey(row.item_name)
    const prev = cat.items.get(key)
    cat.items.set(key, {
      item_name: row.item_name,
      unit: row.unit || prev?.unit || '',
      unit_cost: row.unit_cost ?? prev?.unit_cost ?? null,
      description: prev?.description || '',
      hidden: Boolean(row.is_hidden),
    })
  }
  return [...cats.values()]
    .filter((c) => !c.hidden)
    .map((c) => ({ name: c.name, items: [...c.items.values()].filter((it) => !it.hidden) }))
}

export const findPresetCategory = (presets, name) => presets.find((c) => categoryKey(c.name) === categoryKey(name))
export const findPresetItem = (category, name) => category?.items.find((it) => presetKey(it.item_name) === presetKey(name))

/** รายการนี้เป็นของหัวข้ออื่น ไม่ใช่ของหัวข้อนี้ (รายการที่ไม่อยู่ในหัวข้อไหนเลย = ไม่ใช่ของหัวข้ออื่น) */
export const belongsToOtherCategory = (presets, categoryName, itemName) =>
  !findPresetItem(findPresetCategory(presets, categoryName), itemName) && presets.some((c) => findPresetItem(c, itemName))

/**
 * แถวที่ต้องจำหลังบันทึก BOQ: เฉพาะหัวข้อ/รายการที่ผู้ใช้เลือกหรือพิมพ์เองรอบนี้ (touched) หรือรายการที่รู้จักแล้วแต่หน่วย/ราคาเปลี่ยน
 * เปิด BOQ เก่ามาบันทึกซ้ำจึงไม่ดึงหัวข้อเก่า หรือรายการที่ลบไปแล้ว กลับมา
 */
export function collectPresetRows(categories, presets) {
  const rows = new Map()
  for (const cat of categories) {
    const category = categoryName(cat.name)
    const known = findPresetCategory(presets, category)
    if (!category || (!known && !cat.touched)) continue
    const heading = known?.name || category
    if (!known) rows.set(presetKey(category), { category, item_name: '', unit: null, unit_cost: null, is_hidden: false })
    for (const it of cat.items) {
      const name = it.item_name.trim()
      const knownItem = findPresetItem(known, name)
      if (!name || (!knownItem && !it.touched)) continue
      const unit = it.unit || knownItem?.unit || null
      const unit_cost = Number(it.material_unit_cost) || knownItem?.unit_cost || null
      if (knownItem && unit === (knownItem.unit || null) && unit_cost === (Number(knownItem.unit_cost) || null)) continue
      rows.set(`${presetKey(category)}|${presetKey(name)}`, {
        category: heading, item_name: knownItem?.item_name || name, unit, unit_cost, is_hidden: false,
      })
    }
  }
  return [...rows.values()]
}
