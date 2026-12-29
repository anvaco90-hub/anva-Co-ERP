import { ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, CircleHelp, FolderTree, History, Package, PackageCheck, Plus, RotateCcw, ShoppingCart, TrendingDown } from 'lucide-react'
import { LOAN_DIRECTION, LOAN_OWER } from '../../lib/stockLoans'

const SKY = 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300'
const AMBER = 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300'

// steps: [what to do, what it changes]
const GUIDES = {
  stock: {
    title: 'คลังพัสดุ ใช้ทำอะไร',
    sections: [
      { icon: Package, tone: SKY, name: 'ดูของในสโตร์', about: 'มีอะไร เหลือเท่าไร มูลค่าเท่าไร',
        steps: [['เลือกแท็บ พร้อมเบิก ใกล้หมด หรือ หมดสต็อก', 'ดูอย่างเดียว'], ['ค้นหาชื่อ หรือเลือกหมวดหมู่', 'ดูอย่างเดียว'], ['กดแถวในตารางเพื่อดูล็อตที่มา', 'ดูอย่างเดียว']] },
      { icon: ShoppingCart, tone: AMBER, name: 'ทำงานต่อ', about: 'จากของที่เห็นในหน้านี้',
        steps: [['เบิกของไปใช้', 'ไปหน้าเบิกของ'], ['ของใกล้หมด เปิดใบขอซื้อ (PR)', 'ส่งต่อให้จัดซื้อ'], ['กด "พิมพ์รายงานสต็อก (PDF)"', 'ได้เอกสาร A4']] },
    ],
    note: 'ป้าย "ยืมมาค้างคืน" และ "ให้ยืมอยู่" มาจากแท็บ ยืม-คืน',
  },
  items: {
    title: 'ทะเบียนวัสดุ ใช้ทำอะไร',
    sections: [
      { icon: Plus, tone: SKY, name: 'เพิ่มวัสดุใหม่', about: 'ลงทะเบียนครั้งเดียว ใช้ได้ทุกหน้า',
        steps: [['กด "เพิ่มรายการวัสดุใหม่"', 'เปิดฟอร์ม'], ['เลือกหมวดหมู่', 'ได้รหัสพัสดุอัตโนมัติ'], ['ใส่จุดเตือนสั่งซื้อ', 'ระบบเตือนเมื่อใกล้หมด']] },
      { icon: FolderTree, tone: AMBER, name: 'จัดการหมวดหมู่', about: 'จัดกลุ่มวัสดุให้ค้นง่าย',
        steps: [['กด "จัดการหมวดหมู่"', 'เลื่อนไปท้ายหน้า'], ['เพิ่มหรือแก้ชื่อหมวดหมู่', 'วัสดุเดิมไม่หาย'], ['ลบหมวดหมู่', 'ได้เมื่อไม่มีวัสดุอยู่ข้างใน']] },
    ],
    note: 'ถ้าจำนวนในสโตร์ไม่ตรงกับของจริง ให้ปรับที่แท็บ "คืนของ / ตัดชำรุด"',
  },
  receipts: {
    title: 'รับของเข้า ใช้ทำอะไร',
    sections: [
      { icon: PackageCheck, tone: SKY, name: 'รับของตามใบสั่งซื้อ (PO)', about: 'ของที่จัดซื้อสั่งไว้',
        steps: [['เปิดแท็บ "รอรับของ"', 'เห็น PO ที่รอของ'], ['กด "ตรวจรับ" แล้วนับจำนวน', 'ยังไม่เปลี่ยน'], ['ยืนยันรับเข้า', 'สต็อกเพิ่ม และลงบัญชี']] },
      { icon: ArrowDownToLine, tone: AMBER, name: 'รับวัสดุเข้าโดยตรง', about: 'ซื้อเองโดยไม่มี PO',
        steps: [['กด "รับวัสดุเข้าโดยตรง"', 'เปิดฟอร์ม'], ['เลือกบัญชีที่จ่าย วัสดุ จำนวน ราคา', 'ยังไม่เปลี่ยน'], ['กด "ยืนยันรับเข้าสโตร์"', 'สต็อกเพิ่ม และลงบัญชี']] },
    ],
    note: 'รับเข้าโดยตรงไม่บันทึกภาษีซื้อ · ของที่ยืมคนอื่นมา ให้บันทึกที่แท็บ ยืม-คืน ไม่ใช่หน้านี้',
  },
  issue: {
    title: 'เบิกของ ใช้ทำอะไร',
    sections: [
      { icon: ArrowUpFromLine, tone: SKY, name: 'ส่งคำขอเบิก', about: 'เอาของไปใช้แล้วไม่ต้องคืน',
        steps: [['เลือกปลายทาง ลูกค้า โครงการ ออฟฟิศ หรือหน้างาน', 'กำหนดว่าเป็นต้นทุนของใคร'], ['เลือกวัสดุและจำนวน', 'ยังไม่เปลี่ยน'], ['กด "ส่งคำขอเบิกของ"', 'สต็อกยังไม่ลด']] },
      { icon: Check, tone: AMBER, name: 'หลังส่งคำขอ', about: 'ผู้มีอำนาจตรวจที่ "ประวัติเบิก-คืนพัสดุ"',
        steps: [['อนุมัติ', 'สต็อกลด และลงต้นทุน'], ['ไม่อนุมัติ', 'สต็อกไม่เปลี่ยน']] },
    ],
    note: 'ถ้าให้คนอื่นยืมและต้องได้ของคืน ให้ใช้แท็บ ยืม-คืน',
  },
  adjust: {
    title: 'คืนของ / ตัดชำรุด ใช้ทำอะไร',
    sections: [
      { icon: RotateCcw, tone: SKY, name: 'คืนของเหลือ', about: 'ของที่เบิกไปแล้วใช้ไม่หมด',
        steps: [['เลือกว่าคืนมาจากไหน และเหตุผล', 'ยังไม่เปลี่ยน'], ['เลือกวัสดุและจำนวนที่คืน', 'ยังไม่เปลี่ยน'], ['บันทึก', 'สต็อกเพิ่มทันที']] },
      { icon: TrendingDown, tone: AMBER, name: 'ตัดชำรุด / ปรับลด', about: 'ของเสีย หาย หรือนับแล้วขาด',
        steps: [['เลือกสถานที่ และเหตุผล', 'ยังไม่เปลี่ยน'], ['เลือกวัสดุและจำนวนที่ตัด', 'ยังไม่เปลี่ยน'], ['บันทึก', 'สต็อกลดทันที']] },
    ],
    note: 'หน้านี้ไม่มีขั้นอนุมัติ ตรวจจำนวนก่อนบันทึก · ของที่ยืมมาหรือให้ยืม ให้คืนที่แท็บ ยืม-คืน',
  },
  loans: {
    title: 'ยืม-คืน ใช้อย่างไร',
    sections: [
      { icon: ArrowDownToLine, tone: SKY, name: LOAN_DIRECTION.in, about: `เราไปยืมของเขามาใช้ ${LOAN_OWER.in}`,
        steps: [['กด "ยืมเข้า" แล้วบันทึกใบ', 'สต็อกยังไม่เปลี่ยน'], ['ของมาถึง กด "รับของ"', 'สต็อกเพิ่ม'], ['ส่งของคืนเขา กด "คืนของ"', 'สต็อกลด']] },
      { icon: ArrowUpFromLine, tone: AMBER, name: LOAN_DIRECTION.out, about: `เขามายืมหรือเช่าของเราไปใช้ ${LOAN_OWER.out}`,
        steps: [['กด "ให้ยืม" แล้วบันทึกใบ', 'สต็อกลดทันที'], ['เขาเอาของมาคืน กด "รับคืน"', 'สต็อกเพิ่ม'], ['ของหายหรือไม่คืน กด "ไม่ได้คืน"', 'สต็อกไม่เปลี่ยน']] },
    ],
    note: 'คืนไม่ครบในครั้งเดียวได้ ระบบจำยอดค้างให้ · ใส่ค่าเช่าต่อวันได้ ระบบคูณจำนวนและวันให้ นับถึงวันที่คืนจริง แต่ไม่ลงบัญชี · ดูย้อนหลังและพิมพ์ที่ปุ่ม "ประวัติ / พิมพ์" · ของที่เบิกไปหน้างานแล้วเหลือ ให้คืนที่แท็บ "คืนของ / ตัดชำรุด"',
  },
  issues: {
    title: 'ประวัติเบิก-คืนพัสดุ ใช้ทำอะไร',
    sections: [
      { icon: History, tone: SKY, name: 'ดูย้อนหลัง', about: 'ใครเบิก คืน หรือตัดอะไรไปเมื่อไร',
        steps: [['เลือกแท็บ การเบิก การคืน หรือ ตัดชำรุด', 'ดูอย่างเดียว'], ['กดปุ่มรูปตาท้ายแถว', 'เห็นรายละเอียดเต็ม']] },
      { icon: Check, tone: AMBER, name: 'อนุมัติใบเบิก', about: 'เฉพาะผู้มีอำนาจ อนุมัติใบของตัวเองไม่ได้ (ยกเว้นแอดมิน)',
        steps: [['อนุมัติ', 'สต็อกลด และลงต้นทุน'], ['ไม่อนุมัติ', 'สต็อกไม่เปลี่ยน'], ['ยกเลิกใบที่อนุมัติแล้ว', 'สต็อกคืน และกลับบัญชี']] },
    ],
    note: 'ประวัติของที่ยืมหรือให้ยืม ดูที่แท็บ ยืม-คืน',
  },
}

/** What this store page is for, and what each step changes. Hidden until the user opens it. */
export default function StoreGuide({ page }) {
  const { title, sections, note } = GUIDES[page]
  return (
    <details className="group rounded-xl border border-slate-200 bg-white text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 font-semibold text-slate-900 dark:text-slate-100 [&::-webkit-details-marker]:hidden">
        <CircleHelp className="h-4 w-4 text-[var(--primary)]" />{title}
        <span className="ml-auto flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
          <span className="group-open:hidden">แสดง</span><span className="hidden group-open:inline">ซ่อน</span>
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="grid gap-3 px-4 pb-3 md:grid-cols-2">
        {sections.map(({ icon: Icon, tone, name, about, steps }) => (
          <section key={name} className="rounded-xl bg-[var(--surface-2)] p-3">
            <h2 className="flex items-center gap-2 font-bold text-slate-900 dark:text-slate-100">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="h-4 w-4" /></span>
              <span>{name} <span className="font-normal text-slate-600 dark:text-slate-300">· {about}</span></span>
            </h2>
            <ol className="mt-2 space-y-1">
              {steps.map(([action, effect], i) => (
                <li key={action} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-slate-800 dark:text-slate-200">{i + 1}. {action}</span>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{effect}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
        <p className="text-xs text-slate-600 md:col-span-2 dark:text-slate-300">
          {note}
        </p>
      </div>
    </details>
  )
}
