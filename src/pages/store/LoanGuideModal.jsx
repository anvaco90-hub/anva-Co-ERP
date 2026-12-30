import { ArrowDownToLine, ArrowUpFromLine, CircleHelp } from 'lucide-react'
import { LOAN_DIRECTION, LOAN_OWER } from '../../lib/stockLoans'
import Button from '../../components/common/Button'
import { DetailHeader } from '../../components/common/DetailSplit'
import Modal from '../../components/common/Modal'

// steps: [what to do, what it does to the stock]
const SECTIONS = [
  { icon: ArrowDownToLine, tone: 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300', name: LOAN_DIRECTION.in, about: `เราไปยืมของเขามาใช้ ${LOAN_OWER.in}`,
    steps: [['เลือก "ยืม" แล้ว "เรายืมของเขา" บันทึกใบ', 'สต็อกยังไม่เปลี่ยน'], ['ของมาถึง กด "ไปกดรับของ" แล้วกด "รับของ" ท้ายแถว', 'สต็อกเพิ่ม'], ['ส่งของคืนเขา เลือก "คืน" แล้ว "เราคืนของให้เขา"', 'สต็อกลด']] },
  { icon: ArrowUpFromLine, tone: 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300', name: LOAN_DIRECTION.out, about: `เขามายืมหรือเช่าของเราไปใช้ ${LOAN_OWER.out}`,
    steps: [['เลือก "ยืม" แล้ว "เขายืมของเรา" บันทึกใบ', 'สต็อกลดทันที'], ['เขาเอาของมาคืน เลือก "คืน" แล้ว "เขาคืนของให้เรา"', 'สต็อกเพิ่ม'], ['ของหายหรือไม่คืน เปิดใบใน "ดูรายการ" แล้วกด "ไม่ได้คืน"', 'สต็อกไม่เปลี่ยน']] },
]
const NOTES = [
  'คืนไม่ครบในครั้งเดียวได้ ระบบจำยอดค้างให้',
  'ใส่ค่าเช่าต่อวันได้ ระบบคูณจำนวนและวันให้ นับถึงวันที่คืนจริง แต่ไม่ลงบัญชี',
  'ให้เซ็นรับ-ส่งของ ไปที่ "ดูรายการ" ติ๊กเลือกใบหน้าแถว แล้วกด "พิมพ์ใบลงนาม" ได้แผ่นละใบ',
  'ดูย้อนหลัง กด "แสดงประวัติ" ด้านล่าง พิมพ์รวมทุกใบ กด "พิมพ์" ด้านบน',
  'ของที่เบิกไปหน้างานแล้วเหลือ ให้กดแท็บ "ทำรายการ" แล้วเลือก "คืนของ / ตัดชำรุด"',
]

/** How borrowing and lending works, and what each step does to the stock. */
export default function LoanGuideModal({ onClose }) {
  return (
    <Modal onClose={onClose} size="lg" label="วิธีใช้ ยืม-คืน" dismissOnBackdrop className="overflow-hidden">
      <div className="px-4 pt-4"><DetailHeader icon={CircleHelp} title="วิธีใช้ ยืม-คืน" onClose={onClose} /></div>
      <div className="max-h-[72vh] space-y-3 overflow-y-auto px-4 py-3 text-sm text-slate-800 dark:text-slate-200">
        <div className="grid gap-3 md:grid-cols-2">
          {SECTIONS.map(({ icon: Icon, tone, name, about, steps }) => (
            <section key={name} className="rounded-xl bg-[var(--surface-2)] p-3">
              <h4 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="h-4 w-4" /></span>{name}
              </h4>
              <p className="mt-1 text-slate-600 dark:text-slate-300">{about}</p>
              <ol className="mt-2 space-y-2">
                {steps.map(([action, effect], i) => (
                  <li key={action}>{i + 1}. {action}<span className="block pl-4 text-xs font-semibold text-slate-600 dark:text-slate-300">{effect}</span></li>
                ))}
              </ol>
            </section>
          ))}
        </div>
        <ul className="list-disc space-y-1 pl-5">{NOTES.map((n) => <li key={n}>{n}</li>)}</ul>
      </div>
      <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800">
        <Button variant="secondary" onClick={onClose}>ปิด</Button>
      </div>
    </Modal>
  )
}
