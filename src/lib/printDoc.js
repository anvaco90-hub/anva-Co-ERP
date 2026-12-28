// The one A4 layout of every printed document and report: black and white, company on the left, document on the right.
import { formatThaiDate } from './accounting.js'
import { companyAddressLine, companyTaxLine } from './companyProfile.js'
import { escHtml } from './printElement.js'
import { PRINT_FONT_FAMILY, PRINT_FONT_HEAD, PRINT_SIZE, printWhenReady } from './printFont.js'
import { baht } from './projects.js'
import { toast } from './toast.js'

// accounting style: a negative amount is in brackets
export const money = (n) => (Number(n) < -0.004 ? `(${baht(-n)})` : baht(Math.abs(Number(n) || 0)))
export const date = (d) => (d ? formatThaiDate(d) : '-')

// v is HTML: escape text from records before passing it
export const td = (v, cls = '', span = 1) => `<td${cls ? ` class="${cls}"` : ''}${span > 1 ? ` colspan="${span}"` : ''}>${v}</td>`
export const row = (cells, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}>${cells.join('')}</tr>`
// heads: [label, 'r' for a right-aligned number column, width]
export const table = (heads, rows) =>
  `<table><thead><tr>${heads.map(([h, cls = '', w]) => `<th class="${cls}"${w ? ` style="width:${w}"` : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`

/** Label and value pairs in two columns; pairs without a value are left out. */
export const infoGrid = (pairs) =>
  `<div class="info">${pairs.filter(([, v]) => v).map(([k, v]) => `<div><span>${k}</span> <b>${escHtml(v)}</b></div>`).join('')}</div>`

const DATE_LINE = 'วันที่ ....../....../......'
/** One box per signer: a role, or [role, name]. */
export const signatures = (signers) =>
  `<div class="sigs">${signers.map((s) => [].concat(s)).map(([role, name]) => `<div>${role}<br/>${name ? `(${escHtml(name)})<br/>` : ''}${DATE_LINE}</div>`).join('')}</div>`

const CSS = `
  * { box-sizing: border-box; }
  body { color: #000; margin: 0 auto; font-size: ${PRINT_SIZE.body}pt; line-height: 1.4; }
  h1 { font-size: ${PRINT_SIZE.title}pt; line-height: 1.3; margin: 0; }
  h2 { font-size: ${PRINT_SIZE.heading}pt; margin: 6mm 0 1.5mm; break-after: avoid; }
  p, ul { margin: 0; }
  ul { padding-left: 5mm; }
  .head { display: flex; justify-content: space-between; gap: 8mm; border-bottom: 1.5pt solid #000; padding-bottom: 3mm; margin-bottom: 4mm; }
  .head .doc { text-align: right; white-space: nowrap; }
  .head strong { font-size: ${PRINT_SIZE.heading}pt; }
  .head .doc strong { font-size: ${PRINT_SIZE.title}pt; }
  .sub, .note { font-size: ${PRINT_SIZE.note}pt; color: #444; }
  .note { margin-top: 1mm; text-align: right; }
  .info { display: grid; grid-template-columns: 1fr 1fr; gap: .5mm 8mm; margin: 2mm 0 4mm; }
  .info div { display: flex; gap: 2mm; }
  .info span { flex: 0 0 27mm; color: #444; }
  .warn { border: 1pt solid #000; padding: 2mm 3mm; margin: 4mm 0; font-weight: bold; }
  section { break-inside: avoid; }
  section.long { break-inside: auto; }
  table { width: 100%; border-collapse: collapse; font-size: ${PRINT_SIZE.table}pt; }
  th, td { padding: 1.1mm 1.5mm; text-align: left; vertical-align: top; border-bottom: .5pt solid #ccc; }
  th { border-top: 1pt solid #000; border-bottom: 1pt solid #000; font-weight: 600; vertical-align: bottom; }
  .r { text-align: right; white-space: nowrap; }
  .nw { white-space: nowrap; }
  tr { break-inside: avoid; }
  .memo { padding-left: 6mm; }
  td.memo { font-weight: 400 !important; color: #444; }
  .group td { background: #f2f2f2; font-weight: 600; break-after: avoid; }
  .sum td { border-bottom: 0; }
  .total td { border-top: 1pt solid #000; border-bottom: 1pt solid #000; font-weight: 700; }
  .words { margin-top: 2mm; font-weight: bold; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; align-items: start; }
  .gap { margin-top: 4mm; }
  .net { display: flex; justify-content: space-between; gap: 6mm; border-top: 1pt solid #000; border-bottom: 1pt solid #000; padding: 2mm 1.5mm; margin-top: 5mm; font-size: ${PRINT_SIZE.heading}pt; font-weight: 700; }
  .photo { display: block; max-width: 60mm; max-height: 45mm; margin: 0 0 4mm; }
  .face { display: block; width: 12mm; height: 12mm; object-fit: cover; }
  .sigs { display: flex; justify-content: space-between; margin-top: 18mm; text-align: center; break-inside: avoid; }
  .sigs div { width: 29%; border-top: .75pt solid #000; padding-top: 1.5mm; }
  @media screen { body { padding: 8mm 0; } }`

/** A whole page. `title` names the document on paper; `no` is its number; `sub` holds the lines under it; `body` is HTML. */
export function docHtml({ company, title, no = '', sub = [], body, landscape = false }) {
  const footer = `font: ${PRINT_SIZE.note}pt ${PRINT_FONT_FAMILY};`
  return `<!doctype html>
<html lang="th"><head><meta charset="utf-8" /><title>${escHtml([title, no].filter(Boolean).join(' '))}</title>
<style>
  @page { size: A4${landscape ? ' landscape' : ''}; margin: 14mm 12mm 16mm; @bottom-left { content: "${title}"; ${footer} } @bottom-right { content: "หน้า " counter(page) " / " counter(pages); ${footer} } }
  body { max-width: ${landscape ? 273 : 186}mm; }${CSS}
</style>${PRINT_FONT_HEAD}</head><body>
  <div class="head">
    <div><strong>${escHtml(company.name)}</strong><div class="sub">${escHtml(companyAddressLine(company))}</div><div class="sub">${escHtml(companyTaxLine(company))}</div></div>
    <div class="doc"><strong>${escHtml(title)}</strong>${no ? `<div>เลขที่ <b>${escHtml(no)}</b></div>` : ''}${sub.filter(Boolean).map((s) => `<div class="sub">${escHtml(s)}</div>`).join('')}</div>
  </div>
  ${body}
</body></html>`
}

/**
 * Opens the page in its own window and prints it. Call it straight from the click: a later window is blocked as a pop-up.
 * html may be a promise, for a page that has to look something up first.
 */
export async function printDoc(html) {
  const win = window.open('', '_blank', 'width=900,height=1000')
  if (!win) return toast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาตป๊อปอัปแล้วกดพิมพ์อีกครั้ง', 'error')
  win.document.write(await html)
  win.document.close()
  return printWhenReady(win)
}
