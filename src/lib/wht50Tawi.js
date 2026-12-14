// หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ): one page per document and payee, from resolveWhtRow rows.
import { thaiBahtText, formatThaiDate, formatBaht } from './accounting.js'
import { fromRow, companyTaxLine, companyAddressLine, normalizeTaxId } from './companyProfile.js'
import { escHtml } from './printElement.js'
import { whtDocKey, whtRowsForOutput } from './whtPayee.js'

const FORM_LABELS = { WHT_1: 'ภ.ง.ด.1', WHT_2: 'ภ.ง.ด.2', WHT_3: 'ภ.ง.ด.3', WHT_53: 'ภ.ง.ด.53' }
const CONDITIONS = { 1: 'หัก ณ ที่จ่าย', 2: 'ออกให้ตลอดไป', 3: 'ออกให้ครั้งเดียว' }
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

  return `<section class="page">
  <div class="header">
    <div>
      <h1>หนังสือรับรองการหักภาษี ณ ที่จ่าย (มาตรา 50 ทวิ)</h1>
      <div>แบบยื่นรายการภาษี: <strong>${escHtml(FORM_LABELS[payee.form] || payee.form)}</strong></div>
    </div>
    <div class="meta">
      <div>เลขที่เอกสาร: <strong>${escHtml(payee.documentNo)}</strong></div>
      <div>วันที่จ่ายเงิน: ${escHtml(formatThaiDate(payee.date))}</div>
    </div>
  </div>
  <div class="box">
    <strong>ผู้มีหน้าที่หักภาษี ณ ที่จ่าย (ผู้จ่ายเงิน):</strong> ${escHtml(who.name)}<br/>${escHtml(companyTaxLine(who))}<br/>${escHtml(companyAddressLine(who))}
  </div>
  <div class="box">
    <div><strong>ผู้ถูกหักภาษี ณ ที่จ่าย (ผู้รับเงิน):</strong> ${escHtml(payee.name)}</div>
    <div><strong>เลขประจำตัวผู้เสียภาษี:</strong> ${escHtml(payee.taxId)} · <strong>สาขา:</strong> ${escHtml(payee.branchCode)}</div>
    <div><strong>ที่อยู่:</strong> ${escHtml(payee.address)}</div>
  </div>
  <table>
    <thead><tr>
      <th style="width:45%">ประเภทเงินได้พึงประเมินที่จ่าย</th><th style="width:15%">วัน/เดือน/ปี ที่จ่าย</th>
      <th style="width:15%">จำนวนเงินที่จ่าย (ก่อน VAT)</th><th style="width:10%">อัตราภาษี</th><th style="width:15%">ภาษีที่หักและนำส่งไว้</th>
    </tr></thead>
    <tbody>
      ${rows.map((r) => `<tr><td>${escHtml(r.incomeType)}</td><td class="mid">${escHtml(formatThaiDate(r.date))}</td><td class="num">${money(r.base)}</td><td class="mid">${r.rate}%</td><td class="num">${money(r.wht)}</td></tr>`).join('')}
      <tr class="total"><td colspan="2">รวมเงินที่จ่ายและภาษีที่หักนำส่ง (${escHtml(thaiBahtText(totalWht))})</td><td class="num">${money(sum(rows, 'base'))}</td><td></td><td class="num">${money(totalWht)}</td></tr>
    </tbody>
  </table>
  <div class="note">ผู้จ่ายเงิน: ${[1, 2, 3].map((n) => `${payee.condition === n ? '☑' : '☐'} ${CONDITIONS[n]}`).join('&nbsp;&nbsp;')}</div>
  <div class="sig-row">
    <div>
      <div>ขอรับรองว่าข้อความและตัวเลขดังกล่าวข้างต้นถูกต้องตรงกับความจริงทุกประการ</div>
      <div class="note">เอกสารอ้างอิง: ${escHtml(payee.refNo || '-')}</div>
    </div>
    <div class="sign">
      ${stampUrl ? `<img src="${escHtml(stampUrl)}" alt="ตราประทับ" style="max-width:105px; max-height:105px;" />` : ''}
      <div style="text-align:center;">
        <div style="height:48px;">${signatureUrl ? `<img src="${escHtml(signatureUrl)}" alt="ลายเซ็น" style="max-height:48px;" />` : ''}</div>
        <div class="line">ผู้มีอำนาจลงนาม / ผู้จ่ายเงิน${who.signerName ? `<br/>(${escHtml(who.signerName)})` : ''}</div>
        <div class="note">วันที่ ${escHtml(formatThaiDate(payee.date))}</div>
      </div>
    </div>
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
  body { font-family: 'Sarabun', 'TH SarabunPSK', sans-serif; margin: 24px; color: #111827; font-size: 13px; }
  .page + .page { break-before: page; margin-top: 32px; }
  .box { border: 1.5px solid #1e293b; padding: 14px; margin-bottom: 10px; border-radius: 4px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e293b; padding-bottom: 10px; margin-bottom: 12px; }
  h1 { font-size: 18px; margin: 0 0 2px 0; }
  .meta { text-align: right; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #94a3b8; padding: 7px 8px; font-size: 12px; }
  th { background: #f1f5f9; text-align: center; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .mid { text-align: center; }
  .total { background: #f8fafc; font-weight: bold; }
  .total td:first-child { text-align: right; }
  .note { margin-top: 8px; font-size: 11px; color: #475569; }
  .sig-row { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 24px; }
  .sign { display: flex; align-items: center; gap: 18px; }
  .line { border-top: 1px solid #1e293b; padding-top: 4px; min-width: 180px; }
  @media print { body { margin: 12mm; } .page + .page { margin-top: 0; } }
</style></head>
<body>${pages.join('\n')}</body></html>`
