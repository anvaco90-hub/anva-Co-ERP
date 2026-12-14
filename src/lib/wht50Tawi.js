// หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) on the Revenue Department layout: one A4 page per document and payee.
// Every row of the official form prints, used or not.
import { thaiBahtText, formatThaiDate, formatBaht } from './accounting.js'
import { fromRow, normalizeTaxId } from './companyProfile.js'
import { escHtml } from './printElement.js'
import { whtDocKey, whtRowsForOutput } from './whtPayee.js'

// box numbers as printed on the form; the monthly ภ.ง.ด.1 has no box, salary is certified under 1ก
const FORM_BOXES = ['ภ.ง.ด.1ก', 'ภ.ง.ด.1ก พิเศษ', 'ภ.ง.ด.2', 'ภ.ง.ด.3', 'ภ.ง.ด.2ก', 'ภ.ง.ด.3ก', 'ภ.ง.ด.53']
const FORM_BOX_OF = { WHT_1: 'ภ.ง.ด.1ก', WHT_1K: 'ภ.ง.ด.1ก', WHT_2: 'ภ.ง.ด.2', WHT_2K: 'ภ.ง.ด.2ก', WHT_3: 'ภ.ง.ด.3', WHT_3K: 'ภ.ง.ด.3ก', WHT_53: 'ภ.ง.ด.53' }
const CONDITIONS = ['หัก ณ ที่จ่าย', 'ออกให้ตลอดไป', 'ออกให้ครั้งเดียว', 'อื่น ๆ (ระบุ)']

// [row key, indent level, text]; {spec} is the form's "(ระบุ)" blank, a null key is a heading without amounts
const INCOME_ROWS = [
  ['1', 0, '1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)'],
  ['2', 0, '2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)'],
  ['3', 0, '3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)'],
  ['4a', 0, '4. (ก) ดอกเบี้ย ฯลฯ ตามมาตรา 40 (4) (ก)'],
  [null, 1, '(ข) เงินปันผล เงินส่วนแบ่งกำไร ฯลฯ ตามมาตรา 40 (4) (ข)'],
  [null, 2, '(1) กรณีผู้ได้รับเงินปันผลได้รับเครดิตภาษี โดยจ่ายจาก<br/>กำไรสุทธิของกิจการที่ต้องเสียภาษีเงินได้นิติบุคคลในอัตราดังนี้'],
  ['4b11', 3, '(1.1) อัตราร้อยละ 30 ของกำไรสุทธิ'],
  ['4b12', 3, '(1.2) อัตราร้อยละ 25 ของกำไรสุทธิ'],
  ['4b13', 3, '(1.3) อัตราร้อยละ 20 ของกำไรสุทธิ'],
  ['4b14', 3, '(1.4) อัตราอื่น ๆ (ระบุ) {spec} ของกำไรสุทธิ'],
  [null, 2, '(2) กรณีผู้ได้รับเงินปันผลไม่ได้รับเครดิตภาษี เนื่องจากจ่ายจาก'],
  ['4b21', 3, '(2.1) กำไรสุทธิของกิจการที่ได้รับยกเว้นภาษีเงินได้นิติบุคคล'],
  ['4b22', 3, '(2.2) เงินปันผลหรือเงินส่วนแบ่งของกำไรที่ได้รับยกเว้นไม่ต้องนำมารวม<br/>คำนวณเป็นรายได้เพื่อเสียภาษีเงินได้นิติบุคคล'],
  ['4b23', 3, '(2.3) กำไรสุทธิส่วนที่ได้หักผลขาดทุนสุทธิยกมาไม่เกิน 5 ปี<br/>ก่อนรอบระยะเวลาบัญชีปีปัจจุบัน'],
  ['4b24', 3, '(2.4) กำไรที่รับรู้ทางบัญชีโดยวิธีส่วนได้เสีย (equity method)'],
  ['4b25', 3, '(2.5) อื่น ๆ (ระบุ) {spec}'],
  ['5', 0, '5. การจ่ายเงินได้ที่ต้องหักภาษี ณ ที่จ่าย ตามคำสั่งกรมสรรพากรที่ออกตามมาตรา<br/>3 เตรส เช่น รางวัล ส่วนลดหรือประโยชน์ใด ๆ เนื่องจากการส่งเสริมการขาย รางวัล<br/>ในการประกวด การแข่งขัน การชิงโชค ค่าแสดงของนักแสดงสาธารณะ ค่าจ้าง<br/>ทำของ ค่าโฆษณา ค่าเช่า ค่าขนส่ง ค่าบริการ ค่าเบี้ยประกันวินาศภัย ฯลฯ'],
  ['6', 0, '6. อื่น ๆ (ระบุ) {spec}'],
]

// income types that carry no row number but are named in the text of row 1 or row 5
const ROW_1_TYPES = ['เงินเดือน / ค่าจ้าง / โบนัส (40(1))']
const ROW_5_TYPES = [
  'ค่าบริการ', 'ค่าบริการ / จ้างทำของ', 'ค่าบริการ / ค่าจ้างทำของ', 'ค่าขนส่ง / ค่าเบี้ยประกันวินาศภัย',
  'ค่าโฆษณา', 'ค่าเช่าอสังหาริมทรัพย์ / ยานพาหนะ', 'รางวัล / ส่วนลด / ประโยชน์ใดๆ จากการส่งเสริมการขาย',
]

/** Which form row an income_type label belongs to, and the text for that row's blank. Unknown text goes to row 6. */
export function incomeFormRow(incomeType) {
  const text = String(incomeType ?? '').trim()
  if (!text || ROW_5_TYPES.includes(text)) return { row: '5', spec: '' }
  if (ROW_1_TYPES.includes(text)) return { row: '1', spec: '' }
  // what the user typed, as applyIncomeSpec wrapped it
  const typed = (re) => {
    const found = text.replace(re, '').match(/\(([^()]*(?:\([^()]*\))?[^()]*)\)\s*$/)?.[1] || ''
    return found === 'กรุณาระบุ' ? '' : found
  }
  const dividend = text.match(/^4\.\s*\(ข\)\s*\((\d)\.(\d)\)/)
  if (dividend) {
    const [prefix, group, item] = dividend
    // the list has no 20% choice: its "อัตราอื่น" entry (1.3) is the form's (1.4)
    const row = group === '1' && item === '3' ? '4b14' : `4b${group}${item}`
    if (row === '4b14') return { row, spec: typed(/^.*อัตราอื่น/) }
    return { row, spec: row === '4b25' ? typed(new RegExp(`^${prefix.replace(/[().]/g, '\\$&')}\\s*อื่นๆ`)) : '' }
  }
  if (/^4\.\s*\(ก\)/.test(text)) return { row: '4a', spec: '' }
  if (/^6\./.test(text)) return { row: '6', spec: typed(/^6\.\s*อื่นๆ/) }
  const numbered = text.match(/^([1235])\./)
  if (numbered) return { row: numbered[1], spec: '' }
  return { row: '6', spec: text }
}

const money = (n) => formatBaht(n, false)
const sum = (rows, key) => Math.round(rows.reduce((s, r) => s + r[key], 0) * 100) / 100

export function groupCertificates(resolved) {
  const groups = new Map()
  for (const row of whtRowsForOutput(resolved)) {
    const key = whtDocKey(row)
    if (!groups.has(key)) groups.set(key, { key, payee: row, rows: [] })
    groups.get(key).rows.push(row)
  }
  return [...groups.values()]
}

export function build50TawiHtml({ payer, certificate, signatureUrl, stampUrl }) {
  const { payee, rows } = certificate
  // the payer stored at filing counts only while the document stays filed and the copy is complete
  const stored = payee.status === 'ยื่นภาษีแล้ว' && rows[0].payerSnapshot ? fromRow(rows[0].payerSnapshot) : null
  const who = stored?.name && normalizeTaxId(stored.taxId).length === 13 ? stored : payer
  if (!who?.name || normalizeTaxId(who.taxId).length !== 13) {
    throw new Error('ข้อมูลบริษัทผู้จ่ายไม่ครบ กรอกที่ ตั้งค่าบัญชี > ข้อมูลบริษัท')
  }
  const missing = [...new Set(rows.flatMap((r) => r.missing))]
  if (missing.length) throw new Error(`${payee.documentNo}: ข้อมูลผู้รับเงินไม่ครบ (${missing.join(', ')})`)
  const totalWht = sum(rows, 'wht')
  const date = escHtml(formatThaiDate(payee.date))

  const lines = new Map()
  for (const r of rows) {
    const { row, spec } = incomeFormRow(r.incomeType)
    if (!lines.has(row)) lines.set(row, { rows: [], specs: new Set() })
    lines.get(row).rows.push(r)
    if (spec) lines.get(row).specs.add(spec)
  }
  const incomeRows = INCOME_ROWS.map(([key, indent, label]) => {
    const line = lines.get(key)
    const spec = line?.specs.size ? `<span class="fill">${escHtml([...line.specs].join(', '))}</span>` : '<span class="dots"></span>'
    return `<tr data-row="${key || ''}"><td class="i${indent}">${label.replace('{spec}', () => spec)}</td><td class="mid">${line ? date : ''}</td><td class="num">${line ? money(sum(line.rows, 'base')) : ''}</td><td class="num">${line ? money(sum(line.rows, 'wht')) : ''}</td></tr>`
  }).join('\n      ')

  const box = (on) => `<span class="box">${on ? '✓' : ''}</span>`
  // 13 digits in the printed 1-4-5-2-1 groups; the older 10-digit id stays blank
  const cells = (id, groups) => {
    let at = 0
    return `<span class="taxid">${groups.map((size) => `<span class="grp">${Array.from({ length: size }, () => `<b>${escHtml(id[at++] || '')}</b>`).join('')}</span>`).join('<i>-</i>')}</span>`
  }
  const party = (title, p) => `<div class="party">
    <div class="r"><strong>${title}</strong><span class="end">เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)* ${cells(normalizeTaxId(p.taxId), [1, 4, 5, 2, 1])}</span></div>
    <div class="r"><strong>ชื่อ</strong> <span class="fill grow">${escHtml(p.name)}</span><span class="end">เลขประจำตัวผู้เสียภาษีอากร ${cells('', [1, 4, 4, 1])}</span></div>
    <div class="hint">(ให้ระบุว่าเป็น บุคคล นิติบุคคล บริษัท สมาคม หรือคณะบุคคล)</div>
    <div class="r"><strong>ที่อยู่</strong> <span class="fill grow">${escHtml(p.address)}</span></div>
    <div class="hint">(ให้ระบุ ชื่ออาคาร/หมู่บ้าน ห้องเลขที่ ชั้นที่ เลขที่ ตรอก/ซอย หมู่ที่ ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด)</div>
  </div>`
  // the form has no branch field, so it follows the name of a juristic party
  const withBranch = (name, code, juristic) => (juristic ? `${name} (${code === '00000' ? 'สำนักงานใหญ่' : `สาขา ${code}`})` : name)

  return `<section class="page">
  <div class="copies"><strong>ฉบับที่ 1</strong> <em>(สำหรับผู้ถูกหักภาษี ณ ที่จ่าย ใช้แนบพร้อมกับแบบแสดงรายการภาษี)</em><br/><strong>ฉบับที่ 2</strong> <em>(สำหรับผู้ถูกหักภาษี ณ ที่จ่าย เก็บไว้เป็นหลักฐาน)</em></div>
  <div class="frame">
    <div class="title">
      <h1>หนังสือรับรองการหักภาษี ณ ที่จ่าย</h1>
      <div>ตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร</div>
      <div class="no">เล่มที่ <span class="blank"></span><br/>เลขที่ <span class="blank">${escHtml(payee.documentNo)}</span></div>
    </div>
    ${party('ผู้มีหน้าที่หักภาษี ณ ที่จ่าย : -', { name: withBranch(who.name, who.branchCode, true), taxId: who.taxId, address: [who.address, who.postcode].filter(Boolean).join(' ') })}
    <div class="payee">
      ${party('ผู้ถูกหักภาษี ณ ที่จ่าย : -', { name: withBranch(payee.name, payee.branchCode, payee.form === 'WHT_53'), taxId: payee.taxId, address: payee.address })}
      <div class="pnd">
        <div><strong>ลำดับที่</strong> <span class="seq">${escHtml(certificate.seq || '')}</span> ในแบบ<div class="hint">(ให้สามารถอ้างอิงหรือสอบยันกันได้ระหว่างลำดับที่ตาม<br/>หนังสือรับรองฯ กับแบบยื่นรายการภาษีหักที่จ่าย)</div></div>
        <div class="forms">${FORM_BOXES.map((label, i) => `<span>${box(FORM_BOX_OF[payee.form] === label)} (${i + 1}) <strong>${label}</strong></span>`).join('')}</div>
      </div>
    </div>
  </div>
  <table class="income">
    <thead><tr><th>ประเภทเงินได้พึงประเมินที่จ่าย</th><th>วัน เดือน<br/>หรือปีภาษี ที่จ่าย</th><th>จำนวนเงินที่จ่าย</th><th>ภาษีที่หัก<br/>และนำส่งไว้</th></tr></thead>
    <tbody>
      ${incomeRows}
    </tbody>
    <tfoot>
      <tr class="total"><td colspan="2">รวมเงินที่จ่ายและภาษีที่หักนำส่ง</td><td class="num">${money(sum(rows, 'base'))}</td><td class="num">${money(totalWht)}</td></tr>
      <tr><td colspan="4" class="words"><strong>รวมเงินภาษีที่หักนำส่ง</strong> (ตัวอักษร) <span class="fill">${escHtml(thaiBahtText(totalWht))}</span></td></tr>
    </tfoot>
  </table>
  <div class="strip"><strong>เงินที่จ่ายเข้า</strong> กบข./กสจ./กองทุนสงเคราะห์ครูโรงเรียนเอกชน<span class="dots"></span>บาท กองทุนประกันสังคม<span class="dots"></span>บาท กองทุนสำรองเลี้ยงชีพ<span class="dots"></span>บาท</div>
  <div class="strip pay"><strong>ผู้จ่ายเงิน</strong>${CONDITIONS.map((label, i) => `<span>${box(payee.condition === i + 1)} (${i + 1}) ${label}${i === 3 ? '<span class="dots"></span>' : ''}</span>`).join('')}</div>
  <div class="bottom">
    <div class="warn"><strong>คำเตือน</strong><div>ผู้มีหน้าที่ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย ฝ่าฝืนไม่ปฏิบัติตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร ต้องรับโทษทางอาญาตามมาตรา 35 แห่งประมวลรัษฎากร</div></div>
    <div class="cert">
      <div>ขอรับรองว่าข้อความและตัวเลขดังกล่าวข้างต้นถูกต้องตรงกับความจริงทุกประการ</div>
      <div class="sign">
        <div class="who">
          <div>ลงชื่อ <span class="sigline">${signatureUrl ? `<img src="${escHtml(signatureUrl)}" alt="ลายเซ็น" />` : ''}</span> ผู้จ่ายเงิน</div>
          ${who.signerName ? `<div>(${escHtml(who.signerName)})</div>` : ''}
          <div class="fill">${date}</div>
          <div>(วัน เดือน ปี ที่ออกหนังสือรับรองฯ)</div>
        </div>
        <div class="seal">${stampUrl ? `<img src="${escHtml(stampUrl)}" alt="ตราประทับ" />` : 'ประทับตรา<br/>นิติบุคคล<br/>(ถ้ามี)'}</div>
      </div>
    </div>
  </div>
  <div class="foot"><strong>หมายเหตุ</strong> เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)* หมายถึง
    <div>1. กรณีบุคคลธรรมดาไทย ให้ใช้เลขประจำตัวประชาชนของกรมการปกครอง<br/>2. กรณีนิติบุคคล ให้ใช้เลขทะเบียนนิติบุคคลของกรมพัฒนาธุรกิจการค้า<br/>3. กรณีอื่น ๆ นอกเหนือจาก 1. และ 2. ให้ใช้เลขประจำตัวผู้เสียภาษีอากร (13 หลัก) ของกรมสรรพากร</div>
  </div>
</section>`
}

// withStamp undefined: each certificate follows its own signature setting
export const build50TawiPages = ({ payer, certificates, signatureUrl, stampUrl, withStamp }) =>
  certificates.map((certificate) => {
    const signed = withStamp ?? certificate.rows[0].includeSignature !== false
    return build50TawiHtml({ payer, certificate, signatureUrl: signed ? signatureUrl : null, stampUrl: signed ? stampUrl : null })
  })

export const wrap50Tawi = (title, pages) => `<!DOCTYPE html>
<html lang="th"><head><meta charset="utf-8"/>
<title>หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) - ${escHtml(title)}</title>
<style>
  @page { size: A4; margin: 7mm; }
  * { box-sizing: border-box; }
  body { font-family: 'TH Sarabun New', 'TH SarabunPSK', 'Sarabun', Tahoma, sans-serif; margin: 0 auto; width: 196mm; color: #111; font-size: 8.8pt; line-height: 1.2; }
  .page { break-inside: avoid; }
  .page + .page { break-before: page; }
  .copies { font-size: 8pt; margin-bottom: 1mm; }
  .frame { border: 1px solid #111; border-radius: 2mm; padding: 1.5mm; }
  .title { position: relative; text-align: center; margin-bottom: 1mm; }
  h1 { font-size: 13pt; margin: 0; }
  .no { position: absolute; right: 0; top: 0; text-align: left; }
  .blank { display: inline-block; min-width: 26mm; border-bottom: 1px dotted #555; }
  .party { border: 1px solid #111; border-radius: 2mm; padding: 1mm 2mm; margin-top: 1mm; }
  .payee { border: 1px solid #111; border-radius: 2mm; margin-top: 1mm; }
  .payee .party { border: 0; margin: 0; }
  .r { display: flex; align-items: flex-end; gap: 1.5mm; margin-top: .6mm; }
  .end { margin-left: auto; display: flex; align-items: center; gap: 1.5mm; white-space: nowrap; }
  .grow { flex: 1; min-width: 0; }
  .fill { border-bottom: 1px dotted #555; font-weight: bold; padding: 0 1mm; overflow-wrap: anywhere; }
  .hint { font-size: 7pt; color: #444; padding-left: 7mm; line-height: 1.15; }
  .taxid, .grp { display: inline-flex; align-items: center; }
  .taxid i { font-style: normal; padding: 0 .4mm; }
  .grp b { width: 3.6mm; height: 4.4mm; border: 1px solid #111; border-left-width: 0; text-align: center; line-height: 4.1mm; }
  .grp b:first-child { border-left-width: 1px; }
  .pnd { display: flex; gap: 3mm; padding: 0 2mm 1mm; }
  .pnd .hint { padding: 0; }
  .seq { display: inline-block; width: 24mm; height: 4.5mm; border: 1px solid #111; vertical-align: middle; text-align: center; line-height: 4.2mm; font-weight: bold; }
  .forms { flex: 1; display: grid; grid-template-columns: repeat(4, auto); gap: 1mm 3mm; align-content: center; white-space: nowrap; }
  .box { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1px solid #111; vertical-align: -0.6mm; text-align: center; line-height: 3.3mm; font-weight: bold; }
  table.income { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 1mm; }
  .income th, .income td { border-left: 1px solid #111; border-right: 1px solid #111; padding: .25mm 1.5mm; vertical-align: bottom; }
  .income th { border: 1px solid #111; text-align: center; vertical-align: middle; }
  .income th:nth-child(1) { width: 59%; }
  .income th:nth-child(2) { width: 14%; }
  .income th:nth-child(3) { width: 15%; }
  .income th:nth-child(4) { width: 12%; }
  .income td.i1 { padding-left: 5mm; }
  .income td.i2 { padding-left: 9mm; }
  .income td.i3 { padding-left: 14mm; }
  .income tfoot td { border: 1px solid #111; font-weight: bold; }
  .total td:first-child { text-align: right; }
  .income .words { font-weight: normal; padding: 1.2mm 1.5mm; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mid { text-align: center; white-space: nowrap; }
  .dots { display: inline-block; width: 16mm; border-bottom: 1px dotted #555; }
  .strip { border: 1px solid #111; border-radius: 1.5mm; padding: 1mm 2mm; margin-top: 1mm; }
  .pay { display: flex; justify-content: space-between; gap: 2mm; }
  .bottom { display: flex; gap: 1mm; margin-top: 1mm; }
  .warn, .cert { border: 1px solid #111; border-radius: 2mm; padding: 1.5mm 2mm; }
  .warn { display: flex; gap: 2mm; width: 36%; }
  .warn strong { white-space: nowrap; }
  .cert { flex: 1; text-align: center; }
  .sign { display: flex; align-items: flex-end; justify-content: center; gap: 3mm; margin-top: 1mm; }
  .sigline { display: inline-flex; align-items: flex-end; justify-content: center; width: 45mm; height: 11mm; border-bottom: 1px dotted #555; vertical-align: bottom; }
  .sigline img { max-width: 100%; max-height: 100%; }
  .seal { flex: none; width: 21mm; height: 21mm; border: 1px solid #111; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 7pt; overflow: hidden; }
  .seal img { max-width: 100%; max-height: 100%; }
  .foot { display: flex; gap: 2mm; font-size: 8pt; margin-top: 1mm; }
</style></head>
<body>${pages.join('\n')}</body></html>`
