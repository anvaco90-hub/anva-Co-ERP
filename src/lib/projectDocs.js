import { localYmd } from './dates.js'
import { isCancelledStatus } from './projectFinancials.js'

export const DOC_GROUPS = [
  { key: 'sales', label: 'งานขาย' },
  { key: 'purchasing', label: 'จัดซื้อ' },
  { key: 'accounting', label: 'บัญชี' },
  { key: 'store', label: 'สโตร์' },
]

// สถานะที่เก็บเป็นภาษาอังกฤษ: [คำที่แสดง, key สีของ StatusBadge]; สถานะที่เก็บเป็นไทยแสดงตามเดิม
const STATUS_TH = {
  draft: ['ฉบับร่าง', 'draft'],
  sent: ['ส่งลูกค้าแล้ว', 'in_progress'],
  approved: ['อนุมัติแล้ว', 'success'],
  converted_to_quotation: ['เปิดใบเสนอราคาแล้ว', 'success'],
  expired: ['หมดอายุ', 'warning'],
  archived: ['เก็บถาวร', 'draft'],
  pending: ['รอสั่งซื้อ', 'warning'],
  ordered: ['สั่งซื้อแล้ว', 'success'],
  open: ['รอรับของ', 'in_progress'],
  partial: ['รับบางส่วน', 'warning'],
  received: ['รับครบ', 'success'],
  rejected: ['ปฏิเสธ', 'danger'],
  cancelled: ['ยกเลิก', 'danger'],
  canceled: ['ยกเลิก', 'danger'],
}

const statusOf = (raw) => {
  if (!raw) return null
  const [label, tone] = STATUS_TH[String(raw).toLowerCase()] || [raw, /แล้ว|ครบ/.test(raw) ? 'success' : 'warning']
  return { label, tone: isCancelledStatus(raw) ? 'danger' : tone }
}

const dayOf = (date, createdAt) => date || (createdAt ? localYmd(new Date(createdAt)) : '')
const unitCostOf = (row) => (Number(row.unit_cost) > 0 ? Number(row.unit_cost) : Number(row.inventory_items?.avg_unit_cost || 0))

/**
 * เอกสารทุกฝ่ายของโครงการเป็นรายการเดียว ใหม่สุดก่อน
 * ยอดสโตร์คิดในมุมต้นทุนโครงการ: เบิก = บวก, คืนคลัง = ลบ
 */
export function buildProjectDocs({
  quotations = [], boqs = [], purchaseRequisitions = [], purchaseOrders = [],
  expenses = [], salesInvoices = [], stockIssues = [], stockAdjustments = [],
} = {}) {
  const row = (group, kind, source, rest) => ({
    key: `${kind}-${source.id || rest.no}`,
    group,
    kind,
    cancelled: isCancelledStatus(rest.rawStatus),
    status: statusOf(rest.rawStatus),
    ...rest,
  })

  return [
    ...quotations.map((q) => row('sales', 'QT', q, {
      no: q.quotation_no, date: dayOf(q.issue_date, q.created_at), rawStatus: q.status, to: `/quotations/${q.id}`,
      detail: [q.customer_name, q.approved_po_no && `PO ลูกค้า: ${q.approved_po_no}`].filter(Boolean).join(' · '),
      amount: Number(q.grand_total > 0 ? q.grand_total : q.total_amount || 0),
    })),
    ...boqs.map((b) => row('sales', 'BOQ', b, {
      no: b.boq_no, date: dayOf(null, b.created_at), rawStatus: b.status, to: `/boq/${b.id}`,
      detail: b.title, amount: Number(b.grand_total || 0),
    })),
    ...purchaseOrders.map((po) => row('purchasing', 'PO', po, {
      no: po.po_no, date: dayOf(po.order_date, po.created_at), rawStatus: po.status, to: po.id ? `/purchasing/po/${po.id}` : '/purchasing',
      detail: po.custom_vendor_name || po.vendors?.vendor_name || po.vendor_name,
      amount: Number(po.grand_total > 0 ? po.grand_total : po.total_amount || 0),
    })),
    ...purchaseRequisitions.map((pr) => row('purchasing', 'PR', pr, {
      no: pr.pr_no, date: dayOf(pr.request_date, pr.created_at), rawStatus: pr.status, to: `/purchasing/pr/${pr.id}`,
      detail: pr.notes, amount: null,
    })),
    ...expenses.map((e) => row('accounting', 'EXP', e, {
      // new expenses keep status 'รอดำเนินการ' for good; the paid state is pay_status
      no: e.expense_no, date: dayOf(e.expense_date, e.created_at), rawStatus: e.pay_status || (e.is_legacy === false && e.status === 'รอดำเนินการ' ? 'บันทึกแล้ว' : e.status), to: `/accounting/expenses/${e.id}`,
      detail: e.description || e.expense_category, amount: Number(e.total_amount || 0),
    })),
    ...salesInvoices.map((inv) => row('accounting', 'BL', inv, {
      no: inv.invoice_no, date: dayOf(inv.issue_date, inv.created_at), rawStatus: inv.status, to: `/sales/billing/${inv.id}`,
      detail: `รับชำระแล้ว ${Number(inv.paid_amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`,
      amount: Number(inv.total_amount || 0),
    })),
    ...stockIssues.map((iss) => {
      const lines = iss.stock_issue_items || []
      return row('store', 'เบิก', iss, {
        no: iss.issue_no, date: dayOf(iss.issue_date, iss.created_at), rawStatus: iss.approval_status, to: null,
        detail: [`${lines.length} รายการ`, iss.approval_status === 'รออนุมัติ' && 'ยังไม่นับต้นทุน', iss.notes].filter(Boolean).join(' · '),
        amount: lines.reduce((sum, l) => sum + Number(l.quantity || 0) * unitCostOf(l), 0),
      })
    }),
    ...stockAdjustments
      .map((adj) => ({ adj, qty: Number(adj.qty_after || 0) - Number(adj.qty_before || 0) }))
      .filter(({ qty }) => qty > 0)
      .map(({ adj, qty }) => row('store', 'คืน', adj, {
        no: adj.adj_no, date: dayOf(null, adj.created_at), rawStatus: null, to: null,
        detail: `${adj.inventory_items?.item_name || 'วัสดุคืนคลัง'} (${qty.toLocaleString('th-TH')} ${adj.inventory_items?.unit || 'หน่วย'})`,
        amount: -qty * unitCostOf(adj),
      })),
  ].sort((a, b) => b.date.localeCompare(a.date))
}

export function filterProjectDocs(docs, { group = '', search = '' } = {}) {
  const q = search.trim().toLowerCase()
  return docs.filter((d) =>
    (!group || d.group === group) &&
    (!q || [d.kind, d.no, d.detail, d.status?.label].some((v) => String(v || '').toLowerCase().includes(q))))
}
