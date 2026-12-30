// Every printed page uses Sarabun (สารบรรณ), loaded as a web font so it looks the same on a computer without it installed.
export const PRINT_FONT_FAMILY = "'Sarabun', 'TH Sarabun New', 'TH SarabunPSK', sans-serif"
/** The one type scale of printed paper, in points. src/index.css maps the utility classes of the component papers onto it. */
export const PRINT_SIZE = { title: 16, heading: 12, body: 11, table: 10, note: 9 }
const WEIGHTS = [400, 500, 600, 700, 800]

/** Goes last in the <head> of a print page: it also overrides inline and utility-class fonts. */
export const PRINT_FONT_HEAD = `<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@${WEIGHTS.join(';')}&display=swap" rel="stylesheet" />
<style>body, body * { font-family: ${PRINT_FONT_FAMILY} !important; font-variant-numeric: tabular-nums; }</style>`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Prints `win` once its images and Sarabun are in. A font that fails or hangs never blocks the print. */
export async function printWhenReady(win, { fontTimeout = 10000 } = {}) {
  const doc = win.document
  while (!win.closed && !Array.from(doc.images).every((img) => img.complete)) await sleep(50)

  const deadline = Date.now() + fontTimeout
  const loadFont = async () => {
    // no match means the stylesheet link is still on its way; readyState cannot tell, a document.write page is 'complete' before it
    const ready = async () => (await Promise.all(WEIGHTS.map((w) => doc.fonts.load(`${w} 16px Sarabun`, 'กA1')))).every((faces) => faces.length)
    while (!(await ready()) && Date.now() < deadline) await sleep(50)
  }
  await Promise.race([loadFont().catch(() => {}), sleep(fontTimeout)])

  if (win.closed) return
  win.focus()
  win.print()
}
