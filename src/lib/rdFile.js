// ภ.ง.ด.3 / 3ก / 53: the Revenue Department "FORMAT กลาง" v2.0 (16/06/2568) text file, and the
// sequence numbers it shares with the attachment sheet and 50 ทวิ. Rows come from resolveWhtRow.
import { normalizeTaxId } from './companyProfile.js'
import { whtRowsForOutput } from './whtPayee.js'

export const RD_FORMS = { WHT_3: 'PND3', WHT_3K: 'PND3A', WHT_53: 'PND53' }

const PROVINCES = ('กรุงเทพมหานคร กระบี่ กาญจนบุรี กาฬสินธุ์ กำแพงเพชร ขอนแก่น จันทบุรี ฉะเชิงเทรา ชลบุรี ชัยนาท ชัยภูมิ ชุมพร เชียงราย เชียงใหม่ ตรัง ตราด ตาก '
  + 'นครนายก นครปฐม นครพนม นครราชสีมา นครศรีธรรมราช นครสวรรค์ นนทบุรี นราธิวาส น่าน บึงกาฬ บุรีรัมย์ ปทุมธานี ประจวบคีรีขันธ์ ปราจีนบุรี ปัตตานี '
  + 'พระนครศรีอยุธยา พะเยา พังงา พัทลุง พิจิตร พิษณุโลก เพชรบุรี เพชรบูรณ์ แพร่ ภูเก็ต มหาสารคาม มุกดาหาร แม่ฮ่องสอน ยโสธร ยะลา ร้อยเอ็ด ระนอง '
  + 'ระยอง ราชบุรี ลพบุรี ลำปาง ลำพูน เลย ศรีสะเกษ สกลนคร สงขลา สตูล สมุทรปราการ สมุทรสงคราม สมุทรสาคร สระแก้ว สระบุรี สิงห์บุรี สุโขทัย สุพรรณบุรี '
  + 'สุราษฎร์ธานี สุรินทร์ หนองคาย หนองบัวลำภู อ่างทอง อำนาจเจริญ อุดรธานี อุตรดิตถ์ อุทัยธานี อุบลราชธานี').split(' ')

const MARKERS = [
  ['moo', 'หมู่ที่|หมู่(?!บ้าน)|ม\\.'],
  ['soi', 'ตรอก\\/ซอย|ซอย|ซ\\.'],
  ['street', 'ถนน|ถ\\.'],
  ['tambon', 'ตำบล|ต\\.|แขวง'],
  ['amphur', 'อำเภอ|อ\\.|เขต'],
]

/** Split a one-line Thai address into the file's fields. Text it cannot place stays in building or village. */
export function parseThaiAddress(address) {
  let text = String(address ?? '').replace(/[,\n\r]+/g, ' ').replace(/\s+/g, ' ').trim()
  const out = { building: '', village: '', addNo: '', moo: '', soi: '', street: '', tambon: '', amphur: '', province: '', postal: '' }
  const take = (re, key, value = (m) => m[1]) => {
    const m = text.match(re)
    if (!m) return
    out[key] = value(m).trim()
    text = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim()
  }
  take(/(?:รหัสไปรษณีย์\s*)?(\d{5})$/, 'postal')
  take(/(?:^|\s)(?:กรุงเทพมหานคร|กรุงเทพฯ|กรุงเทพ|กทม\.?)$/, 'province', () => 'กรุงเทพมหานคร')
  if (!out.province) take(/(?:^|\s)(?:จังหวัด|จ\.)\s*(\S+)$/, 'province')
  if (!out.province) take(new RegExp(`(?:^|\\s)(${PROVINCES.join('|')})$`), 'province')

  const found = MARKERS.flatMap(([key, words]) => {
    const m = text.match(new RegExp(`(^|\\s)(?:${words})\\s*`))
    return m ? [{ key, at: m.index, end: m.index + m[0].length }] : []
  }).sort((a, b) => a.at - b.at)
  const rest = [text.slice(0, found[0]?.at ?? text.length)]
  found.forEach((f, i) => {
    const value = text.slice(f.end, found[i + 1]?.at ?? text.length).trim()
    // soi and street names may hold spaces; the others are one word, anything after is left over
    if (f.key === 'soi' || f.key === 'street') { out[f.key] = value; return }
    const [first = '', ...more] = value.split(' ')
    out[f.key] = first
    rest.push(more.join(' '))
  })

  let left = rest.join(' ').replace(/\s+/g, ' ').trim()
  const no = left.match(/^(?:เลขที่\s*)?(\d[\d/-]*)\s*/)
  if (no) { out.addNo = no[1]; left = left.slice(no[0].length) }
  out[left.includes('หมู่บ้าน') ? 'village' : 'building'] = left
  return out
}

const COMPANY_TITLES = [
  ['บริษัท', /^(?:บริษัท|บจก\.|บมจ\.)/],
  ['ห้างหุ้นส่วนจำกัด', /^(?:ห้างหุ้นส่วนจำกัด|หจก\.)/],
  ['ห้างหุ้นส่วนสามัญนิติบุคคล', /^ห้างหุ้นส่วนสามัญนิติบุคคล/],
  ['ห้างหุ้นส่วนสามัญ', /^ห้างหุ้นส่วนสามัญ/],
  ['นิติบุคคลอาคารชุด', /^นิติบุคคลอาคารชุด/],
  ['กิจการร่วมค้า', /^กิจการร่วมค้า/],
  ['มูลนิธิ', /^มูลนิธิ/],
  ['สมาคม', /^สมาคม/],
  ['สหกรณ์', /^สหกรณ์/],
]
const PERSON_TITLES = [['นางสาว', /^(?:นางสาว|น\.ส\.)/], ['นาย', /^นาย/], ['นาง', /^นาง/]]

/** title is '' when a juristic payee has no known prefix; a person without one gets '-' as the format asks. */
export function splitPayeeName(name, form) {
  const text = String(name ?? '').trim()
  const person = form !== 'WHT_53'
  const hit = (person ? PERSON_TITLES : COMPANY_TITLES).find(([, re]) => re.test(text))
  const rest = hit ? text.replace(hit[1], '').trim() : text
  if (!person) return { title: hit?.[0] || '', first: rest, last: '' }
  const [first = '', ...last] = rest.split(/\s+/)
  return { title: hit?.[0] || '-', first, last: last.join(' ') }
}

const byDate = (a, b) => `${a.date}|${a.documentNo}|${a.id}`.localeCompare(`${b.date}|${b.documentNo}|${b.id}`)

/**
 * The lines of one attachment sheet: one per payee with at most three payments, numbered from 1.
 * Pass every row of one form and tax period, so the file, the sheet and 50 ทวิ number alike.
 * shortcut: numbering follows payment date, so a row added to a filed period shifts later numbers;
 * store the number at filing if accountants file additional returns often.
 */
export function pndLines(rows) {
  const payees = new Map()
  for (const r of whtRowsForOutput(rows).sort(byDate)) {
    const key = r.taxId || r.name
    if (!payees.has(key)) payees.set(key, [])
    payees.get(key).push(r)
  }
  const lines = []
  for (const list of payees.values()) {
    for (let i = 0; i < list.length; i += 3) lines.push({ seq: lines.length + 1, rows: list.slice(i, i + 3) })
  }
  return lines
}

/**
 * The stored rows of one return: the form's whole month, or whole year for 3ก. Screen filters do not
 * apply, or the same payee would get another number in the file than on the certificate.
 */
export const returnRows = (records, { form, year, month }) => records.filter((r) => r.tax_type === form
  && Number(r.tax_year) === Number(year) && (form === 'WHT_3K' || Number(r.tax_month) === Number(month)))

export function pndSeqOf(lines, rows) {
  const ids = new Set(rows.map((r) => r.id))
  return lines.filter((l) => l.rows.some((r) => ids.has(r.id))).map((l) => l.seq).join(', ')
}

const squash = (v) => String(v ?? '').replace(/[\s,|]+/g, ' ').trim()
// the format bans these characters, plus comma and quotes
const clean = (v, max = 100) => squash(v)
  .replace(/\//g, '-')
  .replace(/&/g, 'และ')
  .replace(/[*+\\!$%#@'"‘’“”]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max)
  .trim()

const satang = (n) => Math.round(Number((Number(n) * 100).toFixed(6)))
const money = (s) => (s / 100).toFixed(2)
const total = (rows, key) => rows.reduce((s, r) => s + satang(r[key]), 0)
const thaiDate = (iso) => {
  const [y, m, d] = iso.split('-')
  return `${d}${m}${Number(y) + 543}`
}

const ADDRESS_FIELDS = [['building', 40], ['room', 20], ['floor', 20], ['village', 100], ['addNo', 20], ['moo', 20], ['soi', 100], ['street', 100], ['tambon', 50], ['amphur', 50], ['province', 50], ['postal', 5]]
const PND3_REQUIRED = [['amphur', 'อำเภอ/เขต'], ['province', 'จังหวัด'], ['postal', 'รหัสไปรษณีย์']]

/**
 * The upload file of one form and period. Throws with every payee that cannot be written.
 * `changes` lists names and addresses that lost or swapped a banned character.
 * shortcut: sender role 1, มาตรา 3 เตรส only, branch type V, filing by internet; make them inputs if an accountant says otherwise.
 */
export function buildRdFile({ form, rows, company, year, month, userId, formType = '0', sendNo = '0' }) {
  const taxType = RD_FORMS[form]
  if (!taxType) throw new Error('ไฟล์ยื่นแบบมีเฉพาะ ภ.ง.ด.3, 3ก และ 53 เลือกแบบก่อนส่งออก')
  const nid = normalizeTaxId(company?.taxId)
  if (!company?.name || nid.length !== 13) throw new Error('ข้อมูลบริษัทผู้จ่ายไม่ครบ กรอกที่ ตั้งค่าบัญชี > ข้อมูลบริษัท')
  if (!squash(userId)) throw new Error('กรุณาระบุรหัสลงทะเบียน (User ID) ของกรมสรรพากร')
  const lines = pndLines(rows.filter((r) => r.form === form))
  if (!lines.length) throw new Error('ไม่มีรายการสำหรับส่งออก')

  const problems = new Map() // payee and reason to the documents it stops
  const changes = []
  const written = (documentNo, value, max) => {
    const to = clean(value, max)
    if (to !== squash(value)) changes.push({ documentNo, from: squash(value), to })
    return to
  }
  const branch = String(company.branchCode || '0').padStart(6, '0')

  const details = lines.map(({ seq, rows: items }) => {
    const payee = items[0]
    const name = splitPayeeName(payee.name, form)
    const address = parseThaiAddress(payee.address)
    const missing = [
      ...new Set(items.flatMap((r) => r.missing || [])),
      !name.title && 'คำนำหน้าชื่อ (เช่น บริษัท, ห้างหุ้นส่วนจำกัด)',
      ...(form === 'WHT_53' || !payee.address ? [] : PND3_REQUIRED.filter(([k]) => !address[k]).map(([, label]) => label)),
      items.some((r) => ![1, 2, 3].includes(r.condition)) && 'เงื่อนไขการหักต้องเป็น 1-3',
    ].filter(Boolean)
    if (missing.length) {
      const reason = `${payee.name} (${missing.join(', ')})`
      problems.set(reason, [...(problems.get(reason) || []), ...items.map((r) => r.documentNo)])
    }

    const payments = [0, 1, 2].flatMap((i) => {
      const r = items[i]
      return r
        ? [thaiDate(r.date), money(satang(r.rate)), money(satang(r.base)), money(satang(r.wht)), clean(String(r.incomeType).replace(/ \/ /g, ' - ')), String(r.condition)]
        : ['00000000', '0.00', '0.00', '0.00', '', '']
    })
    return [
      'D', String(seq), branch, payee.taxId, '0000000000', name.title,
      written(payee.documentNo, name.first, 100), written(payee.documentNo, name.last, 80),
      ...payments,
      ...ADDRESS_FIELDS.map(([key, max]) => written(payee.documentNo, address[key], max)),
    ]
  })
  if (problems.size) {
    throw new Error(`ข้อมูลผู้รับเงินไม่ครบ: ${[...problems].map(([reason, docs]) => `${[...new Set(docs)].join(', ')} ${reason}`).join('; ')}`)
  }

  const items = lines.flatMap((l) => l.rows)
  const annual = form === 'WHT_3K'
  const mm = annual ? '00' : String(month).padStart(2, '0')
  const yyyy = String(Number(year) + 543)
  const filing = String(formType || 0).padStart(2, '0')
  const send = String(sendNo || 0).padStart(2, '0')
  const tax = money(total(items, 'wht'))
  const header = [
    'H', '0000', nid, branch, '1', taxType, nid, branch,
    branch === '000000' ? 'สำนักงานใหญ่' : '',
    '1', '0', '0', '0', mm, yyyy, 'V', filing,
    String(lines.length), money(total(items, 'base')), tax, '0.00', tax, '0.00', squash(userId), '2',
  ]
  return {
    fileName: `${taxType}_${nid}_${branch}_${yyyy}_${mm}_${filing}_${send}.txt`,
    content: [header, ...details].map((f) => f.join('|') + '\r\n').join(''),
    changes,
    count: lines.length,
    totalBase: total(items, 'base') / 100,
    totalWht: total(items, 'wht') / 100,
  }
}
