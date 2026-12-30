import { AlertCircle, Archive, ArrowDownAZ, ArrowDownToLine, ArrowUpFromLine, Banknote, Building2, Calendar, CheckCircle2, Clock, Landmark, LayoutGrid, PackageCheck, PackageX, SlidersHorizontal, Tag, User, Wallet } from 'lucide-react'

const LOOKS = {
  all: [LayoutGrid, 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'],
  bad: [AlertCircle, 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'],
  soon: [Clock, 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'],
  done: [CheckCircle2, 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'],
  date: [Calendar, 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'],
  company: [Building2, 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'],
  person: [User, 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'],
  name: [ArrowDownAZ, 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'],
  number: [Banknote, 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'],
  bank: [Landmark, 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'],
  cash: [Wallet, 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'],
  // store movements: same icon meaning and colour as the task cards
  receive: [ArrowDownToLine, 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'],
  lend: [ArrowUpFromLine, 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'],
  adjust: [SlidersHorizontal, 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'],
  opening: [Archive, 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'],
  returned: [PackageCheck, 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'],
  damaged: [PackageX, 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'],
  other: [Tag, 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'],
}

const MONTHS = 'มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม'

// first match wins
const BY_MEANING = [
  ['all', /ทั้งหมด|^\s*ทุก|ทั้งปี/],
  ['date', new RegExp(`^(วัน|ราย(เดือน|ปี)|\\d+ วัน|ช่วงวันที่)|พ\\.ศ\\.|${MONTHS}`)],
  ['bad', /ยกเลิก|เกินกำหนด|ไม่อนุมัติ|หมดสต็อก|ขาดงาน|ค้างชำระ/],
  // anchored to the start or end: "บุญรอด" and "รอบ" are not waiting states
  ['soon', /^\s*(ใกล้|ยังไม่|รอ(?![บดง])|กำลัง|มาสาย)|บางส่วน/],
  ['done', /(แล้ว|ครบ)(\s*\(.*\))?$|^\s*(สำเร็จ|เสร็จ|มีของ|ตรงเวลา)/],
  ['soon', /^ค้างคืน/],
  ['receive', /^(รับเข้าสโตร์|ยืมเข้า)/],
  ['lend', /^ให้ยืม/],
  ['adjust', /^ปรับปรุงสต็อก/],
  ['opening', /^ยกมา/],
  ['returned', /^คืนของ/],
  ['damaged', /^ตัดชำรุด/],
  ['cash', /เงินสด/],
  ['bank', /ธนาคาร|โอนเงิน|KBANK|SCB/],
  ['company', /นิติบุคคล/],
  ['person', /บุคคลธรรมดา/],
]

const BY_SORT_KEY = [
  ['date', /วันที่|ล่าสุด|ใหม่|เก่า|กำหนด/],
  ['number', /ยอด|มูลค่า|ราคา|จำนวน|คงเหลือ|งบ/],
  ['name', /ชื่อ|ก-ฮ|A-Z|เลขที่|รหัส|ผู้ขาย/],
]

/** Icon and chip colour of one dropdown choice, taken from what its label means. */
export function optionLook(label, { sort = false, fallback = 'other' } = {}) {
  const found = (sort ? BY_SORT_KEY : BY_MEANING).find(([, re]) => re.test(String(label)))
  const kind = found ? found[0] : fallback
  const [Icon, chip] = LOOKS[kind]
  return { kind, Icon, chip }
}
