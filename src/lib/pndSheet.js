// แบบสรุปและใบแนบ ภ.ง.ด.1 / 1ก / 3 / 3ก / 53 for checking or manual keying; not a copy of the official form.
// Line numbers come from pndLines, the same ones the upload file and 50 ทวิ use.
import { formatThaiDate, formatBaht } from './accounting.js'
import { normalizeTaxId } from './companyProfile.js'
import { escHtml } from './printElement.js'
import { pndLines, RD_FORMS, PAYROLL_FORMS } from './rdFile.js'
import { PRINT_FONT_FAMILY, PRINT_FONT_HEAD, PRINT_SIZE } from './printFont.js'

const TITLES = { WHT_1: 'ภ.ง.ด.1', WHT_1K: 'ภ.ง.ด.1ก', WHT_3: 'ภ.ง.ด.3', WHT_3K: 'ภ.ง.ด.3ก', WHT_53: 'ภ.ง.ด.53' }
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const money = (n) => formatBaht(n, false)
const sum = (rows, key) => rows.reduce((s, r) => s + Math.round(r[key] * 100), 0) / 100

export function buildPndSheetHtml({ form, rows, company, year, month }) {
  const payroll = Boolean(PAYROLL_FORMS[form])
  if (!payroll && !RD_FORMS[form]) throw new Error('แบบนี้ยังไม่มีใบแนบ')
  if (!company?.name || normalizeTaxId(company.taxId).length !== 13) throw new Error('ข้อมูลบริษัทผู้จ่ายไม่ครบ กรอกที่ ตั้งค่าบัญชี > ข้อมูลบริษัท')
  const own = rows.filter((r) => r.form === form)
  const lines = payroll ? own.map((r, i) => ({ seq: i + 1, rows: [r] })) : pndLines(own)
  if (!lines.length) throw new Error('ไม่มีรายการสำหรับพิมพ์')
  const items = lines.flatMap((l) => l.rows)
  const missing = items.filter((r) => r.missing?.length)
  if (missing.length) throw new Error(`ข้อมูลผู้รับเงินไม่ครบ: ${missing.map((r) => `${r.documentNo} (${r.missing.join(', ')})`).join('; ')}`)

  const period = `${form === 'WHT_3K' || form === 'WHT_1K' ? 'ปีภาษี' : `${MONTHS[month - 1]}`} พ.ศ. ${Number(year) + 543}`
  const body = lines.map(({ seq, rows: list }) => list.map((r, i) => `<tr>${i ? '' : `
    <td rowspan="${list.length}" class="mid" data-seq="${seq}">${seq}</td>
    <td rowspan="${list.length}">${escHtml(r.name)}<div class="sub">${escHtml(r.taxId)}</div><div class="sub">${escHtml(r.address)}</div></td>`}
    <td class="mid">${escHtml(formatThaiDate(r.date))}</td><td>${escHtml(r.incomeType)}</td><td class="num">${r.rate || '-'}</td><td class="num">${money(r.base)}</td><td class="num">${money(r.wht)}</td><td class="mid">${r.condition}</td></tr>`).join('')).join('')

  return `<!DOCTYPE html>
<html lang="th"><head><meta charset="utf-8"/>
<title>ใบแนบ ${TITLES[form]} - ${escHtml(period)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; @bottom-right { content: "แผ่นที่ " counter(page) " / " counter(pages); font: ${PRINT_SIZE.note}pt ${PRINT_FONT_FAMILY}; } }
  body { font-size: ${PRINT_SIZE.table}pt; color: #111; margin: 0; }
  h1 { font-size: ${PRINT_SIZE.title}pt; margin: 0 0 1mm; }
  .head th { border: 0; border-bottom: 1px solid #111; padding: 0 0 1mm; text-align: left; font-weight: normal; }
  table { width: 100%; border-collapse: collapse; margin-top: 3mm; }
  th, td { border: 1px solid #111; padding: .8mm 1.5mm; vertical-align: top; }
  tr { break-inside: avoid; }
  .sub { font-size: ${PRINT_SIZE.note}pt; color: #333; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mid { text-align: center; white-space: nowrap; }
  .total td { font-weight: bold; }
  .sign { margin-top: 12mm; text-align: right; }
</style>${PRINT_FONT_HEAD}</head>
<body>
  <table>
    <thead><tr class="head"><th colspan="8"><h1>ใบแนบ ${TITLES[form]} · ${escHtml(period)}</h1>${escHtml(company.name)} · เลขประจำตัวผู้เสียภาษีอากร ${escHtml(company.taxId)} · สาขา ${escHtml(company.branchCode || '00000')}<div><strong>สรุป:</strong> จำนวน ${lines.length} ราย · เงินได้รวม ${money(sum(items, 'base'))} บาท · ภาษีนำส่งรวม ${money(sum(items, 'wht'))} บาท</div></th></tr>
    <tr><th>ลำดับที่</th><th>ผู้มีเงินได้</th><th>วันที่จ่าย</th><th>ประเภทเงินได้</th><th>อัตรา %</th><th>จำนวนเงินที่จ่าย</th><th>ภาษีที่หัก</th><th>เงื่อนไข</th></tr></thead>
    <tbody>${body}
    <tr class="total"><td colspan="5" class="num">รวมทั้งสิ้น</td><td class="num">${money(sum(items, 'base'))}</td><td class="num">${money(sum(items, 'wht'))}</td><td></td></tr></tbody>
  </table>
  <div class="sign">ลงชื่อ ........................................ ผู้จ่ายเงิน${company.signerName ? `<br/>(${escHtml(company.signerName)})` : ''}<br/>วันที่ ........................................</div>
</body></html>`
}
