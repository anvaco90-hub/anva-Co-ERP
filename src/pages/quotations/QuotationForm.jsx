import { toast } from '../../lib/toast'
import { digitsInput, normalizeTaxIdInput } from '../../lib/taxId'
import { Fragment, useEffect, useState, useRef, useMemo } from 'react'
import { useNavigate, useParams, Link, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { baht } from '../../lib/projects'
import {
  QUOTATION_TYPES,
  calculateDocumentPricing,
  generateTypedQuotationNo,
  inferLineProfit,
  inferQuotationTaxType,
  round2,
} from '../../lib/tax'
import { PROFIT_PRESETS, RADIO, RADIO_LABEL, clampDiscount } from '../../lib/formChoices'
import CommercialDiscountCard from '../../components/sales/CommercialDiscountCard'
import { fetchUnifiedCustomers, ensureLegacyCustomerId, ensureCustomerByName } from '../../lib/contactsSync'
import {
  buildQuotationItemsFromBoq,
  matchBoqCustomer,
  syncDraftItemsFromStore,
} from '../../lib/boqToQuotation'
import { saveQuotation } from '../../lib/saveQuotation'
import { setBoqStatus } from '../../lib/boqStatus'
import { customerFormFields, findCustomerById, findCustomerByName, isJuristicName, normalizeName, requiredCustomerErrors } from '../../lib/contactsUtils'
import { groupLinesByCategory, resolveQuotationType } from '../../lib/quotationPrintUtils'
import { categoryName } from '../../lib/boqPresets'
import { PRODUCT_NOTES, PROJECT_INSTALLMENTS, PROJECT_NOTES } from '../../lib/quotationDefaults'
import { checkQuotationStock } from '../../lib/quotationStockCheck'
import { formatIntQty } from '../../lib/store'
import { discardUnusedFile, uploadQuotationFile, openFile } from '../../lib/files'
import R2Image from '../../components/R2Image'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import CurrencyInput from '../../components/CurrencyInput'
import WhtRateInput from '../../components/WhtRateInput'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import InstallmentPlanEditor from '../../components/sales/InstallmentPlanEditor'
import { billedInstallmentSeqs, defaultVatPoint, isQuotationBillingLocked, validateInstallmentPlan } from '../../lib/salesDocuments'
import { saveInstallmentPlan } from '../../lib/salesDocumentsApi'
import SearchableSelect from '../../components/SearchableSelect'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Button from '../../components/common/Button'
import CategoryCard from '../../components/quotations/CategoryCard'
import {
  DollarSign,
  Plus,
  Trash2,
  ArrowLeft,
  Check,
  AlertCircle,
  AlertTriangle,
  Info,
  Warehouse,
  Package,
  Briefcase,
  FileCheck2,
  X,
  RefreshCw,
  Search,
  ChevronUp,
  Eye,
  EyeOff,
} from 'lucide-react'
import { localToday } from '../../lib/dates'
import { lastPriceOf } from '../../lib/lastPurchasePrice'
import Select from '../../components/common/Select'

const CELL_INPUT = '!rounded-lg !px-2 !py-1.5 text-right tabular-nums'

/** ช่องหนึ่งของแถวรายการ: จอเล็กไม่มีหัวตาราง จึงแสดงชื่อช่องกำกับ */
function Cell({ label, className = '', children }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-0.5 block text-xs text-slate-500 dark:text-slate-400 xl:hidden">{label}</span>
      {children}
    </div>
  )
}

// ส่วนลดใหม่เป็น % เท่านั้น เอกสารเก่าที่ลดเป็นบาทคงยอดเดิมไว้จนกว่าผู้ใช้จะเปลี่ยนเอง
const loadedDiscountType = (type, value) => (type !== 'percent' && Number(value) > 0 ? 'amount' : 'percent')

const EMPTY_ITEM = {
  item_id: '',
  item_code: '',
  item_name: '',
  description: '',
  quantity: '1',
  unit: 'ชิ้น',
  base_cost: '0',
  unit_price: '0',
  discount_percent: '0',
  category: '',
  print_hidden: false,
}

const CURRENCIES = [
  { code: 'THB', name: 'THB - บาท (ไทย)' },
  { code: 'USD', name: 'USD - ดอลลาร์สหรัฐ' },
  { code: 'EUR', name: 'EUR - ยูโร' },
  { code: 'JPY', name: 'JPY - เยนญี่ปุ่น' },
  { code: 'CNY', name: 'CNY - หยวนจีน' },
]

const WAREHOUSES = ['สโตร์หลัก (Main Store)', 'คลังสินค้าส่วนกลาง (HQ)', 'คลังหน้างานโครงการ']

export default function QuotationForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [searchParams] = useSearchParams()
  const duplicateFromId = searchParams.get('duplicate_from')
  const boqIdParam = searchParams.get('boq_id')
  const typeParam = searchParams.get('type')
  const projectIdParam = searchParams.get('project_id')
  const initialQuotationType = boqIdParam
    ? QUOTATION_TYPES.PROJECT
    : typeParam === QUOTATION_TYPES.PROJECT
      ? QUOTATION_TYPES.PROJECT
      : QUOTATION_TYPES.PRODUCT

  const [duplicatedFromNo, setDuplicatedFromNo] = useState('')
  const [existingStatus, setExistingStatus] = useState('draft')
  const [quotationType, setQuotationType] = useState(initialQuotationType)

  // 1. ส่วนหัวเอกสารและข้อมูลอ้างอิง
  const [quotationNo, setQuotationNo] = useState('')
  const [issueDate, setIssueDate] = useState(localToday())
  const [validityDays, setValidityDays] = useState('30')
  const [expiryDate, setExpiryDate] = useState('')
  const [salesPerson, setSalesPerson] = useState(profile?.full_name || 'มาเรียม จะปะกียา')
  const [currency, setCurrency] = useState('THB')

  // 2. ข้อมูลลูกค้า
  const [customers, setCustomers] = useState([])
  const [customerName, setCustomerName] = useState('')
  const [linkedCustomer, setLinkedCustomer] = useState(null) // { id, name } ตามที่บันทึกไว้ในใบ
  const [customerAddress, setCustomerAddress] = useState('')
  const [customerPostalCode, setCustomerPostalCode] = useState('')
  const [customerTaxId, setCustomerTaxId] = useState('')
  const [customerBranch, setCustomerBranch] = useState('สำนักงานใหญ่')

  // 3. การเชื่อมโยงโครงการ & BOQ
  const [projects, setProjects] = useState([])
  const [projectId, setProjectId] = useState('')
  const [boqsList, setBoqsList] = useState([])
  const [boqId, setBoqId] = useState('')
  const [refNo, setRefNo] = useState('')

  // 4. รายการสินค้าและบริการ
  const [warehouseName, setWarehouseName] = useState(WAREHOUSES[0])
  const [catalog, setCatalog] = useState([])
  const [items, setItems] = useState([{ ...EMPTY_ITEM }])

  // 5. การคำนวณเงิน มาร์กอัป ส่วนลด และภาษี
  const [markupPercent, setMarkupPercent] = useState('0')
  const [customMarkup, setCustomMarkup] = useState(false)
  const [discountMode, setDiscountMode] = useState(
    initialQuotationType === QUOTATION_TYPES.PRODUCT ? 'whole_bill' : 'none'
  ) // 'none' | 'whole_bill' | 'per_item'
  const [headerDiscountType, setHeaderDiscountType] = useState('percent') // 'percent' | 'amount' (เอกสารเก่าเท่านั้น)
  const [headerDiscountValue, setHeaderDiscountValue] = useState('0')
  const [taxType, setTaxType] = useState('vat_excluded') // 'vat_excluded' | 'vat_included' | 'vat_exempt'
  const [whtRate, setWhtRate] = useState('') // raw text, '' = ไม่หัก
  const whtParsed = parseWhtRate(whtRate)
  const [issuedBy, setIssuedBy] = useState('')
  const [issuedByName, setIssuedByName] = useState('')
  const [issuedAt, setIssuedAt] = useState('')

  // 6. เงื่อนไขและหมายเหตุ
  const [customerNotes, setCustomerNotes] = useState(PRODUCT_NOTES)
  const [internalNotes, setInternalNotes] = useState('')
  const [signatureUrl, setSignatureUrl] = useState('')
  const [attachmentUrl, setAttachmentUrl] = useState('')
  const [attachmentName, setAttachmentName] = useState('')

  // แผนการชำระเงิน + จุดออกใบกำกับภาษี
  const [paymentPlan, setPaymentPlan] = useState({
    plan: 'single',
    rows: [],
    vatPoint: defaultVatPoint(initialQuotationType),
  })
  const [vatPointTouched, setVatPointTouched] = useState(false)
  const [planLocked, setPlanLocked] = useState(false)
  const [closedCards, setClosedCards] = useState({})
  // active BL exists: the stored QT row whose pricing must not change (BL amounts derive from it)
  const [lockedSnapshot, setLockedSnapshot] = useState(null)
  const [billedSeqs, setBilledSeqs] = useState(() => new Set())
  const pricingBaselineRef = useRef(null)
  const [captureBaseline, setCaptureBaseline] = useState(false)
  useEffect(() => {
    if (id || vatPointTouched) return
    setPaymentPlan((p) => ({ ...p, vatPoint: defaultVatPoint(quotationType) }))
  }, [quotationType, vatPointTouched, id])
  // ใบใหม่: หมายเหตุและงวดชำระตั้งต้นตามประเภท เปลี่ยนเฉพาะค่าที่ผู้ใช้ยังไม่ได้แก้
  useEffect(() => {
    if (id) return
    const project = quotationType === QUOTATION_TYPES.PROJECT
    setCustomerNotes((n) => ([PRODUCT_NOTES, PROJECT_NOTES].includes(n) ? (project ? PROJECT_NOTES : PRODUCT_NOTES) : n))
    setPaymentPlan((p) => {
      const untouched = p.rows.length === 0 || JSON.stringify(p.rows) === JSON.stringify(PROJECT_INSTALLMENTS)
      if (!untouched) return p
      return project ? { ...p, plan: 'installments', rows: PROJECT_INSTALLMENTS } : { ...p, plan: 'single', rows: [] }
    })
  }, [quotationType, id])
  const handlePlanChange = (next) => {
    if (next.vatPoint !== paymentPlan.vatPoint) setVatPointTouched(true)
    setPaymentPlan(next)
  }
  const pricingInputs = () =>
    JSON.stringify({
      quotationType, items, markupPercent, discountMode, headerDiscountType, headerDiscountValue, taxType, whtRate,
      vatPoint: paymentPlan.vatPoint,
    })
  useEffect(() => {
    if (!captureBaseline) return
    pricingBaselineRef.current = pricingInputs()
    setCaptureBaseline(false)
  }, [captureBaseline])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sourceError, setSourceError] = useState('') // the saved document did not load in full: saving would replace its items
  const [lookupError, setLookupError] = useState('') // projects / customers / BOQ / item catalog that failed to load: an empty picker must not look like "no data"
  const [errors, setErrors] = useState({})
  const [showCustomerErrors, setShowCustomerErrors] = useState(false)
  const [showItemErrors, setShowItemErrors] = useState(false)
  const fileInputRef = useRef(null)
  const loadedUpdatedAtRef = useRef(null)
  const savedFilesRef = useRef({}) // file keys as loaded, to delete the replaced ones after a save
  const sigInputRef = useRef(null)

  // คำนวณวันหมดอายุอัตโนมัติเมื่อเปลี่ยนวันออกหรือระยะเวลายืนราคา
  useEffect(() => {
    if (issueDate && validityDays) {
      const d = new Date(issueDate)
      d.setDate(d.getDate() + Number(validityDays || 0))
      setExpiryDate(d.toISOString().split('T')[0])
    }
  }, [issueDate, validityDays])

  // สลับประเภทเอกสารในโหมดสร้างใหม่
  const handleSwitchQuotationType = (nextType) => {
    if (id || nextType === quotationType) return
    setQuotationType(nextType)
    setQuotationNo(generateTypedQuotationNo(nextType))
    if (nextType === QUOTATION_TYPES.PROJECT) {
      setDiscountMode('none')
      setHeaderDiscountValue('0')
    } else {
      setBoqId('')
      setDiscountMode('whole_bill')
      setMarkupPercent('0')
      setItems([{ ...EMPTY_ITEM }])
    }
  }

  const fillCustomer = (found) => {
    const c = customerFormFields(found)
    setCustomerAddress(c.address)
    setCustomerPostalCode(c.postalCode)
    setCustomerTaxId(c.taxId)
    setCustomerBranch(c.branch)
  }

  // ฟังก์ชันดึงข้อมูลจาก BOQ มาใส่ในใบเสนอราคา (รับงาน)
  const applyBoqData = async (targetBoqId, boqPool = boqsList, custPool = customers) => {
    setBoqId(targetBoqId)
    if (!targetBoqId) return
    const selectedBoq = boqPool.find((b) => b.id === targetBoqId)
    if (!selectedBoq) return

    setQuotationType(QUOTATION_TYPES.PROJECT)
    if (!id) {
      setQuotationNo(generateTypedQuotationNo(QUOTATION_TYPES.PROJECT))
    }
    setDiscountMode('none')
    setHeaderDiscountValue('0')
    setMarkupPercent(String(Math.max(0, Number(selectedBoq.markup_percent) || 0)))
    setRefNo(selectedBoq.boq_no || '')
    if (selectedBoq.project_id) setProjectId(selectedBoq.project_id)

    const matchedCust = matchBoqCustomer(selectedBoq, custPool)
    if (matchedCust) {
      setCustomerName(matchedCust.customer_name)
      fillCustomer(matchedCust)
    } else if (selectedBoq.customer_name) {
      setCustomerName(selectedBoq.customer_name)
      fillCustomer(null)
    }

    if (selectedBoq.notes) {
      setCustomerNotes(selectedBoq.notes)
    }

    const { data: bItems } = await supabase
      .from('boq_items')
      .select('*')
      .eq('boq_id', targetBoqId)
      .order('sort_order', { ascending: true })

    if (bItems && bItems.length > 0) {
      const converted = buildQuotationItemsFromBoq(selectedBoq, bItems)
      setItems(
        converted.map((row) => ({
          item_id: row.item_id || '',
          item_code: row.item_code || '',
          item_name: row.item_name,
          description: row.description || '',
          quantity: String(row.quantity),
          unit: row.unit || 'ชุด',
          base_cost: String(row.base_cost ?? 0),
          unit_price: String(row.unit_price),
          discount_percent: '0',
          category: row.category || '',
          print_hidden: false,
        }))
      )
    }
  }

  // โหลดโครงการ, ลูกค้า (จาก contacts + customers), BOQ, แคตตาล็อกสินค้า Store
  useEffect(() => {
    Promise.all([
      supabase.from('projects').select('id, project_code, project_name, client_name').order('project_code'),
      fetchUnifiedCustomers({ includeInactive: true }).catch(() => null),
      supabase.from('boqs').select('*').order('created_at', { ascending: false }),
      fetchAll(() => supabase.from('inventory_items').select('*').order('item_name')),
    ]).then(([projRes, unifiedCusts, boqRes, invRes]) => {
      setLookupError(loadErrorOf(projRes, boqRes, invRes) || (unifiedCusts ? '' : 'โหลดทะเบียนลูกค้าไม่สำเร็จ'))
      const projList = projRes.data ?? []
      const custList = unifiedCusts ?? []
      const bList = boqRes.error ? [] : boqRes.data ?? []
      setProjects(projList)
      setCustomers(custList)
      setBoqsList(bList)
      setCatalog(invRes.data ?? [])

      if (!id && boqIdParam) {
        applyBoqData(boqIdParam, bList, custList)
      } else if (!id && projectIdParam) {
        setProjectId(projectIdParam)
        const found = projList.find((p) => p.id === projectIdParam)
        if (found && found.client_name && !customerName) {
          setCustomerName(found.client_name)
          fillCustomer(findCustomerByName(custList, found.client_name))
        }
      }
    })

    if (!id) {
      setQuotationNo(generateTypedQuotationNo(initialQuotationType))

      if (duplicateFromId) {
        Promise.all([
          supabase.from('quotations').select('*').eq('id', duplicateFromId).single(),
          supabase.from('quotation_items').select('*').eq('quotation_id', duplicateFromId).order('sort_order', { ascending: true }).order('id', { ascending: true }),
        ]).then(([qRes, itRes]) => {
          if (!qRes.error && qRes.data) {
            const q = qRes.data
            const srcType = resolveQuotationType(q)
            setQuotationType(srcType)
            setQuotationNo(generateTypedQuotationNo(srcType))
            setDuplicatedFromNo(q.quotation_no)
            setCustomerName(q.customer_name || '')
            setLinkedCustomer(q.customer_id ? { id: q.customer_id, name: q.customer_name } : null)
            setCustomerAddress(q.customer_address || '')
            setCustomerPostalCode(q.customer_postal_code || '')
            setCustomerTaxId(q.customer_tax_id || '')
            setCustomerBranch(q.customer_branch || 'สำนักงานใหญ่')
            setProjectId(q.project_id || '')
            setRefNo(q.ref_no || '')
            setBoqId(srcType === QUOTATION_TYPES.PROJECT ? q.boq_id || '' : '')
            setExistingStatus('draft')
            setWarehouseName(q.warehouse_name || WAREHOUSES[0])
            setMarkupPercent(String(Math.max(0, Number(q.markup_percent) || 0)))
            setDiscountMode(
              srcType === QUOTATION_TYPES.PROJECT
                ? 'none'
                : q.discount_mode && q.discount_mode !== 'none'
                  ? q.discount_mode
                  : 'whole_bill'
            )
            setHeaderDiscountType(loadedDiscountType(q.header_discount_type, q.header_discount_value))
            setHeaderDiscountValue(String(Math.max(0, Number(q.header_discount_value) || 0)))
            setCustomerNotes(q.customer_notes || '')
            setInternalNotes(q.internal_notes || '')
            setTaxType(inferQuotationTaxType(q))
            setWhtRate(whtRateToInput(q.wht_rate))

            if (itRes.data && itRes.data.length > 0) {
              const mkPct = Math.max(0, Number(q.markup_percent) || 0)
              setItems(
                itRes.data.map((i) => {
                  const inferredCost =
                    i.base_cost != null
                      ? Number(i.base_cost)
                      : mkPct > 0
                        ? round2(Number(i.unit_price || 0) / (1 + mkPct / 100))
                        : Number(i.unit_price || 0)
                  return {
                    item_id: i.item_id || '',
                    item_code: i.item_code || '',
                    item_name: i.item_name,
                    description: i.description || '',
                    quantity: String(i.quantity),
                    unit: i.unit || '',
                    base_cost: String(round2(inferredCost)),
                    unit_price: String(i.unit_price),
                    discount_percent: srcType === QUOTATION_TYPES.PRODUCT ? String(i.discount_percent || 0) : '0',
                    category: i.category || '',
                    print_hidden: Boolean(i.print_hidden),
                    ...(i.base_cost != null ? inferLineProfit(i.base_cost, i.unit_price, mkPct) : {}),
                  }
                })
              )
            }
          }
        })
      }
    } else {
      // โหมดแก้ไข (รักษา Snapshot ราคาเดิม ไม่เปลี่ยนตาม Store/BOQ อัตโนมัติ)
      Promise.all([
        supabase.from('quotations').select('*').eq('id', id).single(),
        supabase.from('quotation_items').select('*').eq('quotation_id', id).order('sort_order', { ascending: true }).order('id', { ascending: true }),
        supabase.from('quotation_installments').select('*').eq('quotation_id', id).order('seq', { ascending: true }),
        supabase.from('sales_invoices').select('status, installment_seq, is_legacy').eq('quotation_id', id),
      ]).then(([qRes, itRes, planRes, blRes]) => {
        setSourceError(loadErrorOf(qRes, itRes, planRes))
        if (qRes.error) return setError('ไม่พบใบเสนอราคา')
        const q = qRes.data
        setPaymentPlan({
          plan: q.payment_plan === 'installments' ? 'installments' : 'single',
          rows: (planRes.data || []).map((r) => ({
            seq: r.seq,
            label: r.label,
            amount_type: r.amount_type,
            amount_value: String(r.amount_value),
          })),
          vatPoint: q.vat_point || defaultVatPoint(resolveQuotationType(q)),
        })
        // fail closed: unknown billing state counts as locked
        const locked = Boolean(blRes.error) || isQuotationBillingLocked(blRes.data || [])
        if (itRes.error || planRes.error) setError('โหลดรายการหรือแผนงวดไม่สำเร็จ: ' + loadErrorOf(itRes, planRes))
        if (blRes.error) setError('ตรวจสอบใบวางบิลไม่สำเร็จ จึงล็อกราคาและแผนงวดไว้ก่อน: ' + (blRes.error.message || ''))
        setPlanLocked(locked)
        setBilledSeqs(billedInstallmentSeqs(blRes.data || []))
        setLockedSnapshot(locked ? q : null)
        setCaptureBaseline(locked)
        const loadedType = resolveQuotationType(q)
        setQuotationType(loadedType)
        setQuotationNo(q.quotation_no)
        setIssueDate(q.issue_date)
        setValidityDays(String(q.validity_days || 30))
        setExpiryDate(q.expiry_date || '')
        setSalesPerson(q.sales_person || '')
        setCurrency(q.currency || 'THB')
        setCustomerName(q.customer_name || '')
        setLinkedCustomer(q.customer_id ? { id: q.customer_id, name: q.customer_name } : null)
        setCustomerAddress(q.customer_address || '')
        setCustomerPostalCode(q.customer_postal_code || '')
        setCustomerTaxId(q.customer_tax_id || '')
        setCustomerBranch(q.customer_branch || 'สำนักงานใหญ่')
        setProjectId(q.project_id || '')
        setBoqId(q.boq_id || '')
        setRefNo(q.ref_no || '')
        setExistingStatus(q.status || 'draft')
        setWarehouseName(q.warehouse_name || WAREHOUSES[0])
        setMarkupPercent(String(Math.max(0, Number(q.markup_percent) || 0)))
        setDiscountMode(
          loadedType === QUOTATION_TYPES.PROJECT
            ? 'none'
            : q.discount_mode && q.discount_mode !== 'none'
              ? q.discount_mode
              : Number(q.discount_amount || 0) > 0 && !(itRes.data || []).some((x) => Number(x.discount_percent || 0) > 0)
                ? 'whole_bill'
                : (itRes.data || []).some((x) => Number(x.discount_percent || 0) > 0)
                  ? 'per_item'
                  : 'whole_bill'
        )
        setHeaderDiscountType(loadedDiscountType(q.header_discount_type, q.header_discount_value ?? q.discount_amount))
        setHeaderDiscountValue(
          String(
            q.header_discount_value != null
              ? Number(q.header_discount_value)
              : Number(q.discount_amount || 0)
          )
        )
        setCustomerNotes(q.customer_notes || '')
        setInternalNotes(q.internal_notes || '')
        setSignatureUrl(q.signature_url || '')
        setAttachmentUrl(q.attachment_url || '')
        savedFilesRef.current = { signature: q.signature_url, attachment: q.attachment_url }
        loadedUpdatedAtRef.current = q.updated_at || null
        setIssuedBy(q.issued_by || '')
        setIssuedByName(q.issued_by_name || '')
        setIssuedAt(q.issued_at || '')
        setTaxType(inferQuotationTaxType(q))
        setWhtRate(whtRateToInput(q.wht_rate))

        if (itRes.data && itRes.data.length > 0) {
          const mkPct = Math.max(0, Number(q.markup_percent) || 0)
          setItems(
            itRes.data.map((i) => {
              const inferredCost =
                i.base_cost != null
                  ? Number(i.base_cost)
                  : mkPct > 0
                    ? round2(Number(i.unit_price || 0) / (1 + mkPct / 100))
                    : Number(i.unit_price || 0)
              return {
                id: i.id,
                item_id: i.item_id || '',
                item_code: i.item_code || '',
                item_name: i.item_name,
                description: i.description || '',
                quantity: String(i.quantity),
                unit: i.unit || '',
                base_cost: String(round2(inferredCost)),
                unit_price: String(i.unit_price),
                discount_percent: loadedType === QUOTATION_TYPES.PRODUCT ? String(i.discount_percent || 0) : '0',
                category: i.category || '',
                print_hidden: Boolean(i.print_hidden),
                ...(i.base_cost != null ? inferLineProfit(i.base_cost, i.unit_price, mkPct) : {}),
              }
            })
          )
        }
      })
    }
  }, [id])

  // ใบเดิมผูกลูกค้าด้วย id: ลูกค้าถูกเปลี่ยนชื่อในทะเบียนแล้วก็ยังเป็นรายเดิม ไม่ใช่ลูกค้าใหม่
  const registryCustomer =
    findCustomerByName(customers, customerName) ||
    (linkedCustomer && normalizeName(linkedCustomer.name) === normalizeName(customerName)
      ? findCustomerById(customers, linkedCustomer.id)
      : null)
  const isNewCustomer = Boolean(customerName.trim()) && !registryCustomer
  const newCustomerErrors = isNewCustomer
    ? requiredCustomerErrors({
        address: customerAddress,
        postalCode: customerPostalCode,
        taxId: customerTaxId,
        juristic: isJuristicName(customerName),
      })
    : {}
  const customerErrors = showCustomerErrors ? newCustomerErrors : {}
  const customerOutdated = []
  if (registryCustomer && linkedCustomer) {
    const latest = customerFormFields(registryCustomer)
    for (const [label, next, current] of [
      ['ชื่อ', registryCustomer.customer_name, customerName],
      ['เลขภาษี', latest.taxId, customerTaxId],
      ['ที่อยู่', latest.address, customerAddress],
      ['รหัสไปรษณีย์', latest.postalCode, customerPostalCode],
    ]) {
      if (next.trim() && next.trim() !== current.trim()) customerOutdated.push(label)
    }
  }
  const applyLatestCustomer = () => {
    setCustomerName(registryCustomer.customer_name)
    setLinkedCustomer({ id: registryCustomer.id, name: registryCustomer.customer_name })
    fillCustomer(registryCustomer)
  }

  // ชื่อที่มีในทะเบียน: เติมข้อมูลให้ครบ / เปลี่ยนจากรายเดิมเป็นชื่อใหม่: ล้างข้อมูลรายเดิมออก
  // (ลูกค้าใหม่ที่กำลังพิมพ์ต่อ ไม่ล้างช่องที่ผู้ใช้กรอกเองแล้ว)
  const handleSelectCustomer = (cName) => {
    setCustomerName(cName)
    const found = findCustomerByName(customers, cName)
    if (found || registryCustomer) fillCustomer(found)
  }

  // ตัวเลือกสำหรับ SearchableSelect ของลูกค้า
  const customerOptions = customers.map((c) => ({
    value: c.customer_name,
    label: c.customer_name,
    subLabel: [c.customer_code, c.branch_no ? `สาขา ${c.branch_no}` : '', c.phone].filter(Boolean).join(' • '),
    badge: c.tax_id ? `Tax: ${c.tax_id}` : '',
    keywords: `${c.customer_code || ''} ${c.tax_id || ''} ${c.address || ''} ${c.phone || ''}`,
    danger: c.is_active === false ? 'ระงับใช้งาน' : '',
  }))

  // เมื่อเลือกโครงการ ให้ดึงชื่อลูกค้าถ้าโครงการมีระบุ
  const handleSelectProject = (pId) => {
    setProjectId(pId)
    const found = projects.find((p) => p.id === pId)
    if (found && found.client_name && !customerName) {
      handleSelectCustomer(found.client_name)
    }
  }

  // เลือกสินค้าจาก Store เข้าแถวรายการ (สำหรับประเภทขายสินค้า)
  const handleSelectCatalogItem = (index, invId) => {
    if (invId && items.some((it, idx) => idx !== index && it.item_id === invId)) {
      toast('วัสดุ/สินค้านี้ถูกเลือกในรายการอื่นแล้ว สามารถเลือกได้เพียงครั้งเดียว')
      return
    }
    const selectedInv = catalog.find((c) => c.id === invId) || null
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== index) return it
        if (!selectedInv) {
          return {
            ...it,
            item_id: '',
            item_code: '',
            item_name: '',
            base_cost: '0',
          }
        }
        return {
          ...it,
          item_id: selectedInv.id,
          item_code: selectedInv.item_code || '',
          item_name: selectedInv.item_name || '',
          unit: selectedInv.unit || it.unit || 'ชิ้น',
          base_cost: String(round2(lastPriceOf(selectedInv))),
        }
      })
    )
  }

  // ซิงค์ต้นทุนล่าสุดจาก Store เฉพาะตอนยังเป็นฉบับร่าง (Draft) เท่านั้น
  const handleSyncStoreCosts = () => {
    if (existingStatus !== 'draft') return
    setItems((prev) => syncDraftItemsFromStore(prev, catalog, existingStatus))
  }

  // อัปเดตรายการสินค้า
  const updItem = (index, key, val) => {
    const next = items.map((it, idx) => {
      if (idx !== index) return it
      const updated = { ...it, [key]: val }
      // บังคับจำนวนวัสดุให้เป็นจำนวนเต็มเฉพาะโหมดขายสินค้า (โหมดรับงาน BOQ รองรับทศนิยม)
      if (key === 'quantity' && isProductMode) {
        const cleanInt = val === '' ? '' : String(Math.max(1, parseInt(val, 10) || 1))
        updated.quantity = cleanInt
      }
      if (key === 'item_name') {
        const found = catalog.find((c) => c.item_name.toLowerCase() === String(val).trim().toLowerCase())
        updated.item_id = found ? found.id : ''
        updated.item_code = found?.item_code || ''
        if (found) {
          if (!updated.unit && found.unit) updated.unit = found.unit
          if (!Number(updated.base_cost) && lastPriceOf(found) > 0) {
            updated.base_cost = String(round2(lastPriceOf(found)))
          }
          if (!Number(updated.unit_price) && lastPriceOf(found) > 0) {
            updated.unit_price = String(round2(lastPriceOf(found)))
          }
        }
      }
      return updated
    })
    setItems(next)
  }

  // กำไรเฉพาะแถว: แถวที่ยังไม่แก้ใช้กำไรเริ่มต้นของทั้งใบ
  const lineProfit = (it) =>
    it.profit_type
      ? { type: it.profit_type, value: it.profit_value }
      : { type: 'percent', value: markupPercent }
  const setLineProfit = (index, type, value) =>
    setItems((prev) =>
      prev.map((it, i) =>
        i === index
          ? { ...it, profit_type: type, profit_value: value === '' || Number(value) >= 0 ? value : '0' }
          : it
      )
    )
  // สลับหน่วยแล้วแปลงค่าให้ ราคาขายจึงไม่กระโดด
  const switchLineProfitType = (index, type) => {
    const it = items[index]
    const current = lineProfit(it)
    if (current.type === type) return
    const cost = Number(it.base_cost) || 0
    const value = Number(current.value) || 0
    const converted = type === 'amount' ? (cost * value) / 100 : cost > 0 ? (value / cost) * 100 : 0
    setLineProfit(index, type, String(round2(converted)))
  }
  const ownProfitCount = items.filter((it) => it.profit_type).length
  const clearLineProfits = () =>
    setItems((prev) => prev.map(({ profit_type: _t, profit_value: _v, ...it }) => it))

  // คำนวณยอดเงินด้วย Unified Pricing Pipeline ชุดเดียวกับ BOQ
  const isProductMode = quotationType === QUOTATION_TYPES.PRODUCT
  const effectiveDiscountMode = isProductMode ? discountMode : 'none'
  const showLineDiscount = effectiveDiscountMode === 'per_item'
  const isCustomMarkup = customMarkup || !PROFIT_PRESETS.some((p) => Number(p) === Number(markupPercent || 0))
  const unitLabel = currency === 'THB' ? 'บาท' : currency
  const rowGrid = !isProductMode
    ? 'xl:grid-cols-[2rem_minmax(0,1fr)_6rem_5rem_8rem_8rem_6rem]'
    : showLineDiscount
      ? 'xl:grid-cols-[2rem_minmax(0,1fr)_4.5rem_4.5rem_6.5rem_8.5rem_6.5rem_4.5rem_7rem_4.25rem]'
      : 'xl:grid-cols-[2rem_minmax(0,1fr)_4.5rem_4.5rem_6.5rem_8.5rem_6.5rem_7rem_4.25rem]'
  // หมวดจาก BOQ (เฉพาะใบรับงาน) ใบขายสินค้าเป็นกลุ่มเดียวไม่มีหัว
  const itemGroups = isProductMode
    ? [{ category: null, rows: items.map((item, idx) => ({ item, idx })) }]
    : groupLinesByCategory(items)
  const hasCategories = itemGroups.some((g) => g.category)

  const toggleCategoryHidden = (rows) => {
    const hide = !rows.every((r) => r.item.print_hidden)
    const targets = new Set(rows.map((r) => r.idx))
    setItems((prev) => prev.map((it, i) => (targets.has(i) ? { ...it, print_hidden: hide } : it)))
  }

  const addItemToCategory = (category, rows) => {
    const after = rows[rows.length - 1].idx + 1
    setItems((prev) => [...prev.slice(0, after), { ...EMPTY_ITEM, category: category || '' }, ...prev.slice(after)])
  }

  // หัวคอลัมน์มาตรฐานสำหรับหน้าจอคอมพิวเตอร์
  const columnHeader = (
    <div className={`hidden xl:grid gap-2 erp-thead px-3 py-2 ${rowGrid}`}>
      <span className="text-center">#</span>
      <span>{isProductMode ? 'สินค้าจาก Store *' : 'ชื่อสินค้า / รายการงาน *'}</span>
      <span className="text-right">จำนวน</span>
      <span className="text-center">หน่วย</span>
      {isProductMode && <span className="text-right">ต้นทุน/หน่วย</span>}
      {isProductMode && <span>กำไร/หน่วย</span>}
      <span className="text-right">{isProductMode ? 'ราคาขาย/หน่วย' : 'ราคา/หน่วย'}</span>
      {showLineDiscount && <span className="text-right">ลด %</span>}
      <span className="text-right">รวม ({currency})</span>
      <span />
    </div>
  )

  const catalogOptions = useMemo(
    () =>
      catalog.map((c) => ({
        value: c.id,
        label: c.item_name,
        badge: c.item_code,
        subLabel: `คงเหลือ ${formatIntQty(c.qty_on_hand || 0)} ${c.unit || ''}`,
        active: c.is_active !== false,
      })),
    [catalog]
  )

  const pricing = useMemo(
    () =>
      calculateDocumentPricing({
        items,
        markupPercent,
        pricingFromCost: isProductMode,
        discountMode: effectiveDiscountMode,
        headerDiscountType,
        headerDiscountValue,
        taxType,
        vatRate: 7,
        whtRate: whtParsed.rate,
      }),
    [
      items,
      markupPercent,
      isProductMode,
      effectiveDiscountMode,
      headerDiscountType,
      headerDiscountValue,
      taxType,
      whtParsed.rate,
    ]
  )

  const liveStockRows = useMemo(
    () => checkQuotationStock(items, catalog),
    [items, catalog]
  )

  const lineTotals = pricing.lineRows
  const subtotal = pricing.subtotal
  const totalDiscount = pricing.discountAmount
  const afterDiscount = pricing.afterDiscount
  const amountBeforeVat = pricing.amountBeforeVat
  const vatAmount = pricing.vatAmount
  const totalWithVat = pricing.totalWithVat
  const whtAmount = pricing.whtAmount
  const grandTotal = pricing.grandTotal

  // จัดการอัปโหลดไฟล์แนบและลายเซ็น
  const handleUploadFile = async (e, type) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      setBusy(true)
      const url = await uploadQuotationFile(file)
      discardUnusedFile('quotations', type === 'signature' ? signatureUrl : attachmentUrl, url)
      if (type === 'signature') {
        setSignatureUrl(url)
      } else {
        setAttachmentUrl(url)
        setAttachmentName(file.name)
      }
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setBusy(false)
      e.target.value = '' // the same file can be picked again after an error
    }
  }

  // บันทึกใบเสนอราคา
  async function save() {
    setError('')
    if (sourceError) {
      setError('บันทึกไม่ได้: โหลดใบเสนอราคาเดิมไม่ครบ ถ้าบันทึกรายการเดิมจะหาย กรุณาโหลดหน้านี้ใหม่ (' + sourceError + ')')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    const newErrors = {}
    if (!whtParsed.ok) newErrors.whtRate = whtParsed.error

    if (!quotationNo.trim()) {
      newErrors.quotationNo = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุเลขที่เอกสาร)'
    }
    if (!customerName.trim()) {
      newErrors.customerName = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (กรุณาระบุชื่อลูกค้า/บริษัท)'
    }
    // ลูกค้าใหม่ต้องมีข้อมูลพอสำหรับออกใบกำกับภาษีก่อนเข้าทะเบียน
    if (isNewCustomer) {
      setShowCustomerErrors(true)
      if (Object.keys(newCustomerErrors).length > 0) newErrors.newCustomer = 'ข้อมูลลูกค้าใหม่ไม่ครบ'
    }
    if (!issueDate) {
      newErrors.issueDate = 'ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุวันที่ออกเอกสาร)'
    }

    if (Number(markupPercent) < 0 || isNaN(Number(markupPercent))) {
      newErrors.markupPercent = 'อัตรามาร์กอัป % ห้ามติดลบ'
    }

    // กรองเอาเฉพาะแถวที่มีการกรอกชื่อสินค้าจริง (ตัดแถวว่างทิ้งอัตโนมัติ)
    const validItems = (items || []).filter(
      (i) => i.item_name && i.item_name.trim()
    )

    if (validItems.length === 0) {
      setShowItemErrors(true)
      newErrors.items = 'รายการสินค้า/บริการยังไม่ได้กรอก (กรุณาระบุอย่างน้อย 1 รายการ)'
    } else {
      const hasInvalidItem = validItems.some((i) => {
        const invalidQty = !i.quantity || Number(i.quantity) <= 0 || isNaN(Number(i.quantity))
        const invalidCostOrPrice = isProductMode
          ? i.base_cost === '' || isNaN(Number(i.base_cost)) || Number(i.base_cost) < 0
          : i.unit_price === '' || isNaN(Number(i.unit_price)) || Number(i.unit_price) < 0
        return invalidQty || invalidCostOrPrice
      })
      if (hasInvalidItem) {
        setShowItemErrors(true)
        newErrors.items = isProductMode
          ? 'รายการสินค้ามีช่องที่ยังไม่กรอกครบถ้วน (กรุณาระบุสินค้า จำนวน > 0 และต้นทุน >= 0)'
          : 'รายการสินค้า/บริการมีช่องที่ยังไม่กรอกครบถ้วน (กรุณาระบุจำนวน > 0 และราคาต่อหน่วย)'
      }
    }

    if (planLocked && (!lockedSnapshot || pricingInputs() !== pricingBaselineRef.current)) {
      setError('มีใบวางบิลที่ยังไม่ยกเลิกแล้ว ห้ามแก้ไขรายการสินค้า ราคา ส่วนลด ประเภท ภาษี หรือจุดออกใบกำกับภาษี (ยกเลิกใบวางบิลก่อนหากต้องการแก้ไข)')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }

    {
      const planCheck = validateInstallmentPlan({
        plan: paymentPlan.plan,
        rows: paymentPlan.rows,
        total: totalWithVat,
      })
      if (!planCheck.ok) newErrors.paymentPlan = planCheck.errors.join(', ')
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      setError('ไม่สามารถบันทึกได้: มีช่องที่ยังไม่ได้กรอกครบถ้วน (กรุณาตรวจสอบช่องที่มีข้อความเตือนสีแดง)')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }

    setBusy(true)

    const isUUID = (val) => typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)

    const matchedCust = registryCustomer
    // ชื่อที่พิมพ์เองและยังไม่มีในระบบ -> สร้างเป็นลูกค้าใหม่ (รายเก่าที่ยังไม่อยู่ในสมุดรายชื่อก็เพิ่มให้ครบ)
    let resolvedCustomerId = null
    if (matchedCust?.contactId) {
      resolvedCustomerId = await ensureLegacyCustomerId(matchedCust).catch((err) => {
        toast(`บันทึกใบเสนอราคาได้ แต่ยังไม่ผูกกับทะเบียนลูกค้า: ${err.message}`, 'error')
        return null
      })
    } else {
      const created = await ensureCustomerByName(customerName, {
        address: customerAddress,
        tax_id: customerTaxId,
        postal_code: customerPostalCode,
        branch: customerBranch,
      }).catch(() => null)
      // ใบเสนอราคายังบันทึกต่อได้ แม้ลงสมุดรายชื่อไม่สำเร็จ
      if (!created?.contactId) toast('ไม่สามารถบันทึกลูกค้าใหม่ลงสมุดรายชื่อได้', 'error')
      if (created?.is_active === false) toast(`"${created.customer_name}" มีในทะเบียนแล้วแต่ถูกระงับอยู่ เปิดใช้งานได้ที่ทะเบียนลูกค้าและผู้ขาย`, 'info')
      if (created?.matchedByTax) toast(`เลขผู้เสียภาษีนี้เป็นของ "${created.customer_name}" ในทะเบียน จึงผูกกับรายเดิม ไม่ได้เพิ่มลูกค้าใหม่`, 'info')
      resolvedCustomerId = created?.id || null
    }

    const savePricing = calculateDocumentPricing({
      items: validItems,
      markupPercent,
      pricingFromCost: isProductMode,
      discountMode: effectiveDiscountMode,
      headerDiscountType,
      headerDiscountValue,
      taxType,
      vatRate: 7,
      whtRate: whtParsed.rate,
    })

    const targetStatus = id ? existingStatus : 'draft'
    const isIssuedDoc = targetStatus !== 'draft'
    const resolvedIssuerId = isIssuedDoc
      ? isUUID(issuedBy)
        ? issuedBy
        : isUUID(profile?.id)
          ? profile.id
          : null
      : isUUID(issuedBy)
        ? issuedBy
        : null
    const resolvedIssuerName = isIssuedDoc
      ? issuedByName || profile?.full_name || salesPerson.trim() || null
      : issuedByName || null
    const resolvedIssuedAt = isIssuedDoc ? issuedAt || new Date().toISOString() : issuedAt || null

    const payload = {
      quotation_no: quotationNo.trim(),
      type: quotationType,
      issue_date: issueDate,
      quotation_date: issueDate, // รองรับ schema ทั้งสองเวอร์ชัน
      validity_days: parseInt(validityDays, 10) || 30,
      expiry_date: expiryDate || null,
      valid_until: expiryDate || null,
      sales_person: salesPerson.trim() || null,
      currency: currency || 'THB',
      customer_id: isUUID(resolvedCustomerId) ? resolvedCustomerId : null,
      customer_name: customerName.trim(),
      customer_address: customerAddress.trim() || null,
      customer_postal_code: customerPostalCode.trim() || null,
      customer_tax_id: customerTaxId.trim() || null,
      customer_branch: customerBranch.trim() || 'สำนักงานใหญ่',
      project_id: isUUID(projectId) ? projectId : null,
      boq_id: quotationType === QUOTATION_TYPES.PROJECT && isUUID(boqId) ? boqId : null,
      ref_no: refNo.trim() || null,
      warehouse_name: warehouseName || 'สโตร์หลัก',
      markup_percent: savePricing.markupPercent,
      discount_mode: savePricing.discountMode,
      header_discount_type:
        savePricing.discountMode === 'whole_bill' ? headerDiscountType : 'amount',
      header_discount_value:
        savePricing.discountMode === 'whole_bill'
          ? Math.max(0, round2(headerDiscountValue))
          : 0,
      total_cost: savePricing.totalCost,
      subtotal: savePricing.subtotal,
      discount_amount: savePricing.discountAmount,
      after_discount: savePricing.afterDiscount,
      tax_type: taxType,
      vat_rate: taxType === 'vat_exempt' ? 0 : 7,
      vat_amount: savePricing.vatAmount,
      wht_rate: whtParsed.rate,
      wht_amount: savePricing.whtAmount,
      grand_total: savePricing.grandTotal,
      total_amount: savePricing.grandTotal, // รองรับ schema ทั้งสองเวอร์ชัน
      customer_notes: customerNotes.trim() || null,
      notes: customerNotes.trim() || null,
      internal_notes: internalNotes.trim() || null,
      signature_url: signatureUrl || null,
      attachment_url: attachmentUrl || null,
      issued_by: resolvedIssuerId,
      issued_by_name: resolvedIssuerName,
      issued_at: resolvedIssuedAt,
    }

    if (isUUID(profile?.id)) {
      payload.created_by = profile.id
    }

    // locked: keep the stored pricing exactly (no recalculation drift against issued BLs)
    if (planLocked && lockedSnapshot) {
      for (const k of [
        'type', 'markup_percent', 'discount_mode', 'header_discount_type', 'header_discount_value', 'total_cost',
        'subtotal', 'discount_amount', 'after_discount', 'tax_type', 'vat_rate', 'vat_amount', 'wht_rate',
        'wht_amount', 'grand_total', 'total_amount',
      ]) {
        if (k in lockedSnapshot) payload[k] = lockedSnapshot[k]
      }
    }

    try {
      const currentId = isUUID(id) ? id : null
      // รายการย่อยพร้อม Snapshot ต้นทุน (`base_cost`) และราคาขายสุทธิ (`unit_price`, `total_amount`); null = ล็อกแล้ว ไม่แตะรายการ
      const itemRows = planLocked ? null : validItems.map((it, idx) => {
        const lineCalc = savePricing.lineRows[idx]
        const qty = isProductMode
          ? Math.max(1, parseInt(it.quantity, 10) || 1)
          : Number(it.quantity) > 0
            ? Number(it.quantity)
            : 1
        return {
          id: isUUID(it.id) ? it.id : null,
          item_id: isUUID(it.item_id) ? it.item_id : null,
          item_code: it.item_code || null,
          item_name: it.item_name.trim(),
          description: it.description?.trim() || null,
          quantity: qty,
          unit: it.unit?.trim() || 'ชิ้น',
          base_cost: lineCalc?.baseUnitCost ?? round2(it.base_cost || 0),
          unit_price: lineCalc?.unitSellingPrice ?? round2(it.unit_price || 0),
          discount_percent: lineCalc?.itemDiscountPercent ?? 0,
          total_amount: lineCalc?.lineTotal ?? 0,
          category: isProductMode ? null : categoryName(it.category) || null,
          sort_order: idx,
          print_hidden: !isProductMode && Boolean(it.print_hidden),
        }
      })

      const savedHeader = await saveQuotation(supabase, { id: currentId, header: payload, items: itemRows, expectedUpdatedAt: loadedUpdatedAtRef.current, expectedStatus: targetStatus })
      const savedId = savedHeader.id
      if (savedHeader.warning) toast(savedHeader.warning, 'error')
      loadedUpdatedAtRef.current = savedHeader.updated_at
      discardUnusedFile('quotations', savedFilesRef.current.signature, signatureUrl)
      discardUnusedFile('quotations', savedFilesRef.current.attachment, attachmentUrl)
      if (savedHeader.quotation_no) {
        setQuotationNo(savedHeader.quotation_no)
      }

      if (!id && quotationType === QUOTATION_TYPES.PROJECT && isUUID(boqId)) {
        const boqWarning = await setBoqStatus(supabase, boqId, 'converted_to_quotation')
        if (boqWarning) toast(boqWarning, 'error')
      }

      // locked QT: plan save still runs; the API keeps billed rows and only rewrites unbilled ones
      if (isUUID(savedId) && (!planLocked || paymentPlan.plan === 'installments')) {
        try {
          await saveInstallmentPlan(savedId, {
            plan: paymentPlan.plan,
            rows: paymentPlan.rows.map((r) => ({ ...r, amount_value: Number(r.amount_value) })),
            vatPoint: paymentPlan.vatPoint,
          })
        } catch (planErr) {
          // QT already saved: send user to its edit page (avoids duplicate create on re-save)
          toast('บันทึกใบเสนอราคาแล้ว แต่บันทึกแผนงวดไม่สำเร็จ: ' + (planErr.message || ''))
          // the plan save may have touched the row; the page stays mounted, so read the version again
          const { data: fresh } = await supabase.from('quotations').select('updated_at').eq('id', savedId).maybeSingle()
          loadedUpdatedAtRef.current = fresh?.updated_at || null
          navigate(`/quotations/${savedId}/edit`)
          return
        }
      }

      navigate(`/quotations/${savedId}`)
    } catch (err) {
      console.error('Final quotation save error:', err)
      setError(err.message || 'บันทึกใบเสนอราคาไม่สำเร็จ')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="w-full space-y-3 pb-16">
      <PageHeader
        icon={isProductMode ? Package : Briefcase}
        title={id ? `แก้ไขใบเสนอราคา ${quotationNo}` : 'สร้างใบเสนอราคา'}
        subtitle={isProductMode ? 'งานขายสินค้า (QT-S): ราคาขาย = ต้นทุน + กำไร' : 'งานโครงการ (QT-P): ใช้ราคาเสนอขายสุทธิจาก BOQ'}
        actions={
          <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate('/quotations')}>
            กลับหน้ารายการ
          </Button>
        }
      />

      {/* แจ้งเตือนเมื่อคัดลอกมาจากเอกสารเดิม */}
      {duplicatedFromNo && (
        <div className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/90 dark:bg-sky-950/40 p-3 text-sm text-sky-900 dark:text-sky-300 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2.5">
            <Info className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>กำลังสร้างใบเสนอราคาใหม่โดยคัดลอกข้อมูลจาก: <strong className="font-mono text-sky-800 dark:text-sky-200">{duplicatedFromNo}</strong></span>
          </div>
          <span className="text-xs text-sky-800 dark:text-sky-300 font-bold bg-sky-200/70 dark:bg-sky-900/60 px-3 py-0.5 rounded-md border border-sky-300 dark:border-sky-700">
            สำเนาฉบับร่างใหม่
          </span>
        </div>
      )}

      <LoadError error={lookupError} />

      {/* กล่องแสดง Error */}
      {error && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/50 p-3 text-sm text-rose-800 dark:text-rose-300 flex items-center gap-2.5 shadow-xs">
          <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* การ์ดที่ 1: ส่วนหัวเอกสาร ประเภท และข้อมูลโครงการ */}
      <div className="rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-sm space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">1. ข้อมูลเอกสาร</h2>

        {/* เลือกประเภทเอกสาร (เปลี่ยนไม่ได้หลังสร้างแล้ว) */}
        {!id && (
          <div role="radiogroup" aria-label="ประเภทใบเสนอราคา" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-700 dark:text-slate-200">
            <span className="font-semibold">ประเภท</span>
            {[
              [QUOTATION_TYPES.PRODUCT, 'งานขายสินค้า (Store · QT-S)'],
              [QUOTATION_TYPES.PROJECT, 'งานโครงการ (BOQ · QT-P)'],
            ].map(([type, label]) => (
              <label key={type} className={RADIO_LABEL}>
                <input
                  type="radio"
                  name="quotation-type"
                  className={RADIO}
                  checked={quotationType === type}
                  onChange={() => handleSwitchQuotationType(type)}
                />
                {label}
              </label>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              เลขที่เอกสาร (Auto) *
            </label>
            <input
              className={fieldErrorClass(
                errors.quotationNo,
                'input text-sm font-mono font-bold bg-slate-50 dark:bg-slate-800/80 text-sky-700 dark:text-sky-400 border-slate-200 dark:border-slate-700'
              )}
              value={quotationNo}
              onChange={(e) => {
                setQuotationNo(e.target.value)
                if (errors.quotationNo) setErrors((prev) => ({ ...prev, quotationNo: '' }))
              }}
              placeholder="เช่น QT2026110012"
            />
            <FieldError error={errors.quotationNo} />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              วันที่ออกเอกสาร *
            </label>
            <input
              type="date"
              className={fieldErrorClass(errors.issueDate, 'input text-sm')}
              value={issueDate}
              onChange={(e) => {
                setIssueDate(e.target.value)
                if (errors.issueDate) setErrors((prev) => ({ ...prev, issueDate: '' }))
              }}
            />
            <FieldError error={errors.issueDate} />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              กำหนดยืนราคา (วัน) *
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="1"
                className="input text-sm w-24 text-center font-bold font-mono"
                value={validityDays}
                onChange={(e) => setValidityDays(e.target.value)}
              />
              <span className="text-sm text-slate-500 dark:text-slate-400">
                วัน (หมดอายุ: <b className="text-slate-700 dark:text-slate-300">{expiryDate || '-'}</b>)
              </span>
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              พนักงานขาย / ผู้เสนอ *
            </label>
            <input
              className="input text-sm"
              value={salesPerson}
              onChange={(e) => setSalesPerson(e.target.value)}
              placeholder="ชื่อผู้รับผิดชอบ"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              สกุลเงิน (Currency)
            </label>
            <Select
              className="input text-sm"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              เชื่อมโยงโปรเจกต์ (โครงการ)
            </label>
            <SearchableProjectSelect
              projects={projects}
              value={projectId}
              onChange={(val) => handleSelectProject(val)}
              placeholder="พิมพ์รหัส หรือชื่อโครงการเพื่อค้นหา..."
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              เลขที่อ้างอิง (Ref No.)
            </label>
            <input
              className="input text-sm"
              placeholder="เช่น REF-6901 / เลขที่สั่งจ้าง"
              value={refNo}
              onChange={(e) => setRefNo(e.target.value)}
            />
          </div>

          {!id && !isProductMode && boqsList.length > 0 && (
            <div>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                ดึงรายการขายสุทธิจาก BOQ *
              </label>
              <SearchableSelect
                value={boqId}
                onChange={(v) => applyBoqData(v)}
                placeholder="-- เลือกเอกสาร BOQ (พิมพ์เลขที่เพื่อค้นหา) --"
                options={boqsList.map((b) => ({
                  value: b.id,
                  badge: b.boq_no,
                  label: b.title || b.customer_name || 'BOQ',
                  keywords: `${b.boq_no} ${b.title || ''} ${b.customer_name || ''}`,
                }))}
              />
            </div>
          )}
        </div>
      </div>

      {/* การ์ดที่ 2: ข้อมูลลูกค้าและสถานที่ส่งมอบ */}
      <div className="rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-sm space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">2. ข้อมูลลูกค้าและสถานที่ส่งมอบ</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              ชื่อลูกค้า / บริษัทลูกค้า *
            </label>
            <SearchableSelect
              options={customerOptions}
              value={customerName}
              onChange={(val) => {
                handleSelectCustomer(val)
                if (errors.customerName) setErrors((prev) => ({ ...prev, customerName: '' }))
              }}
              onCustomChange={(val) => {
                handleSelectCustomer(val)
                if (errors.customerName) setErrors((prev) => ({ ...prev, customerName: '' }))
              }}
              allowCustom={true}
              placeholder="พิมพ์ค้นหาชื่อลูกค้า, เลขภาษี หรือพิมพ์ชื่อลูกค้าใหม่..."
              customPlaceholder="กด Enter เพื่อใช้ชื่อลูกค้ารายใหม่นี้"
              error={errors.customerName}
            />
            <FieldError error={errors.customerName} />
            {isNewCustomer && customers.length > 0 && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">ลูกค้าใหม่: กรอกช่องที่มี * ให้ครบ ระบบเพิ่มเข้าทะเบียนให้เมื่อบันทึก</p>
            )}
            {customerOutdated.length > 0 && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                {customerOutdated.includes('ชื่อ') && <>ในทะเบียนชื่อ &quot;{registryCustomer.customer_name}&quot; · </>}
                ข้อมูลต่างจากทะเบียน: {customerOutdated.join(', ')}{' '}
                <button type="button" onClick={applyLatestCustomer} className="font-semibold underline cursor-pointer">
                  ใช้ข้อมูลล่าสุด
                </button>
                {existingStatus !== 'draft' && ' (ใบนี้ออกแล้ว ถ้าปรับควรส่งฉบับใหม่ให้ลูกค้า)'}
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              เลขประจำตัวผู้เสียภาษี{isNewCustomer && isJuristicName(customerName) && ' *'}
            </label>
            <input
              className={fieldErrorClass(customerErrors.taxId, 'input text-sm font-mono')}
              inputMode="numeric"
              value={customerTaxId}
              onChange={(e) => setCustomerTaxId(normalizeTaxIdInput(e.target.value))}
            />
            <FieldError error={customerErrors.taxId} />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              ที่อยู่สำหรับออกเอกสาร{isNewCustomer && ' *'}
            </label>
            <input
              className={fieldErrorClass(customerErrors.address, 'input text-sm')}
              value={customerAddress}
              onChange={(e) => setCustomerAddress(e.target.value)}
            />
            <FieldError error={customerErrors.address} />
            {id && planLocked && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                มีใบวางบิลแล้ว: ที่อยู่ที่แก้ตรงนี้ไม่กระทบใบวางบิล/ใบกำกับภาษีที่ออกไปแล้ว (เอกสารเหล่านั้นเก็บที่อยู่ ณ วันที่ออก)
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              รหัสไปรษณีย์{isNewCustomer && ' *'}
            </label>
            <input
              className={fieldErrorClass(customerErrors.postalCode, 'input text-sm w-full font-mono')}
              inputMode="numeric"
              value={customerPostalCode}
              onChange={(e) => setCustomerPostalCode(digitsInput(e.target.value, 5))}
            />
            <FieldError error={customerErrors.postalCode} />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              สำนักงาน / สาขา
            </label>
            <input
              className="input text-sm"
              value={customerBranch}
              onChange={(e) => setCustomerBranch(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              เลือกคลังสินค้าส่งมอบ (Warehouse)
            </label>
            <Select
              className="input text-sm"
              value={warehouseName}
              onChange={(e) => setWarehouseName(e.target.value)}
            >
              {WAREHOUSES.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      {/* active BL: items, pricing, discount and tax are read-only (BL amounts derive from them) */}
      {planLocked && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-800 dark:text-amber-300">
          มีใบวางบิลที่ยังไม่ยกเลิก: รายการสินค้า ราคา ส่วนลด และภาษีถูกล็อก แก้ไขได้เฉพาะข้อมูลทั่วไป หมายเหตุ และงวดที่ยังไม่วางบิล
        </div>
      )}
      <fieldset disabled={planLocked} className="min-w-0 space-y-3">
        {/* การ์ดที่ 3: ตารางรายการ + กำไรและส่วนลด */}
        <div className="rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {isProductMode ? '3. รายการสินค้า กำไร และส่วนลด' : '3. รายการงานและวัสดุจาก BOQ'}
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-sm text-slate-500 dark:text-slate-400">
              {id && existingStatus !== 'draft' && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  Snapshot ราคาถูกล็อกแล้ว ({existingStatus})
                </span>
              )}
              <span>คลัง: <b className="text-slate-800 dark:text-slate-200">{warehouseName}</b></span>
              {isProductMode && (!id || existingStatus === 'draft') && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={handleSyncStoreCosts}
                  title="ดึงราคาซื้อล่าสุด (ก่อน VAT) จาก Store เฉพาะขณะที่ใบเสนอราคายังเป็นฉบับร่าง (Draft)"
                >
                  ดึงต้นทุนล่าสุด
                </Button>
              )}
            </div>
          </div>

          {isProductMode && (
            <div className="space-y-2 rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm text-slate-700 dark:text-slate-200">
              <div role="radiogroup" aria-label="กำไรเริ่มต้น" className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="w-24 shrink-0 font-semibold">กำไรเริ่มต้น</span>
                {PROFIT_PRESETS.map((pct) => (
                  <label key={pct} className={RADIO_LABEL}>
                    <input
                      type="radio"
                      name="default-profit"
                      className={RADIO}
                      checked={!isCustomMarkup && Number(markupPercent || 0) === Number(pct)}
                      onChange={() => {
                        setCustomMarkup(false)
                        setMarkupPercent(pct)
                        if (errors.markupPercent) setErrors((prev) => ({ ...prev, markupPercent: '' }))
                      }}
                    />
                    {pct === '0' ? 'ไม่บวก' : `${pct}%`}
                  </label>
                ))}
                <label className={RADIO_LABEL}>
                  <input
                    type="radio"
                    name="default-profit"
                    className={RADIO}
                    checked={isCustomMarkup}
                    onChange={() => setCustomMarkup(true)}
                  />
                  กำหนดเอง
                </label>
                {isCustomMarkup && (
                  <span className="inline-flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      aria-label="กำไรเริ่มต้นกำหนดเอง (%)"
                      className={fieldErrorClass(errors.markupPercent, `input ${CELL_INPUT} !w-20`)}
                      value={markupPercent}
                      onChange={(e) => {
                        const raw = e.target.value
                        setMarkupPercent(raw === '' || Number(raw) >= 0 ? raw : '0')
                        if (errors.markupPercent) setErrors((prev) => ({ ...prev, markupPercent: '' }))
                      }}
                    />
                    %
                  </span>
                )}
                {ownProfitCount > 0 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    ตั้งกำไรเอง {ownProfitCount} แถว{' '}
                    <button
                      type="button"
                      onClick={clearLineProfits}
                      className="font-semibold text-emerald-700 underline dark:text-emerald-400 cursor-pointer"
                    >
                      ใช้กำไรเริ่มต้นทุกแถว
                    </button>
                  </span>
                )}
              </div>
              <FieldError error={errors.markupPercent} />

              <CommercialDiscountCard
                className="border-t border-slate-200 pt-2 dark:border-slate-700"
                discountMode={discountMode}
                discountType={headerDiscountType}
                discountValue={headerDiscountValue}
                discountAmount={totalDiscount}
                unitLabel={unitLabel}
                onModeChange={(mode) => {
                  setDiscountMode(mode)
                  if (mode !== 'whole_bill') {
                    setHeaderDiscountValue('0')
                    setHeaderDiscountType('percent')
                  }
                }}
                onValueChange={setHeaderDiscountValue}
              >
                {headerDiscountType === 'amount' && (
                  <button
                    type="button"
                    onClick={() => {
                      setHeaderDiscountValue(String(subtotal > 0 ? round2((totalDiscount / subtotal) * 100) : 0))
                      setHeaderDiscountType('percent')
                    }}
                    className="text-xs font-semibold text-emerald-700 underline dark:text-emerald-400 cursor-pointer"
                    title="เอกสารเดิมลดเป็นจำนวนเงิน เปลี่ยนแล้วยอดอาจต่างเล็กน้อยจากการปัดเศษ"
                  >
                    เปลี่ยนเป็น %
                  </button>
                )}
              </CommercialDiscountCard>
            </div>
          )}

          <div className={hasCategories ? 'space-y-3' : 'overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600'}>
            {!hasCategories && columnHeader}

            {itemGroups.map(({ category, rows }, groupIdx) => {
              const allHidden = rows.every((r) => r.item.print_hidden)
              const groupName = category || 'รายการอื่นๆ'
              const body = (
                <>
                  {hasCategories && columnHeader}
                  {rows.map(({ item: it, idx }) => {
              const rowNo = rows.findIndex((r) => r.idx === idx) + 1
              const hidden = !isProductMode && Boolean(it.print_hidden)
              const calc = lineTotals[idx]
              const stock = liveStockRows[idx]
              const profit = lineProfit(it)
              const nameEmpty = showItemErrors && !it.item_name?.trim()
              const qtyEmpty = showItemErrors && (!it.quantity || Number(it.quantity) <= 0)
              const costOrPriceEmpty =
                showItemErrors &&
                (isProductMode
                  ? it.base_cost === '' || isNaN(Number(it.base_cost)) || Number(it.base_cost) < 0
                  : it.unit_price === '' || isNaN(Number(it.unit_price)) || Number(it.unit_price) < 0)
              // billed QTs are already fulfilled: a live shortfall badge there is stale noise
              const showStock = !planLocked && it.item_name?.trim() && stock && stock.status !== 'service'

              return (
                <div
                  key={idx}
                  className={`border-t border-slate-300 px-3 py-2 dark:border-slate-600 ${
                    nameEmpty || qtyEmpty || costOrPriceEmpty ? 'bg-rose-50/40 dark:bg-rose-950/20' : ''
                  }`}
                >
                  <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 xl:items-start ${rowGrid} ${hidden ? 'opacity-50' : ''}`}>
                    <span className="hidden h-9 items-center justify-center font-mono text-xs text-slate-500 dark:text-slate-400 xl:flex">
                      {rowNo}
                    </span>

                    <Cell label={`รายการที่ ${rowNo}`} className="col-span-2 sm:col-span-4 xl:col-span-1">
                      {isProductMode ? (
                        <SearchableSelect
                          size="sm"
                          icon={Search}
                          allowCustom
                          value={catalog.some((c) => c.id === it.item_id) ? it.item_id : it.item_name}
                          onChange={(val, opt) => {
                            if (opt?.isCustom) {
                              setItems((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, item_id: '', item_code: '', item_name: val } : row))
                              )
                            } else handleSelectCatalogItem(idx, val)
                          }}
                          options={catalogOptions
                            .filter((o) => o.value === it.item_id || (o.active && !items.some((x) => x.item_id === o.value)))
                            .map((o) => (o.value === it.item_id ? { ...o, subLabel: '' } : o))}
                          maxOptions={60}
                          customLabel={(text) => `ใช้ "${text}" เป็นรายการใหม่`}
                          placeholder="ค้นหารหัส หรือชื่อสินค้า..."
                          error={nameEmpty ? 'กรุณาเลือกหรือพิมพ์ชื่อสินค้า' : ''}
                        />
                      ) : (
                        // งานโครงการ: ชื่อรายการเป็นข้อความ เลือกจากคลังหรือพิมพ์เองได้ (เดิมใช้ datalist ของเบราว์เซอร์ ซึ่งแสดงเป็นกล่องดำ)
                        <SearchableSelect
                          size="sm"
                          icon={Search}
                          allowCustom
                          value={it.item_name}
                          onChange={(val) => updItem(idx, 'item_name', val || '')}
                          options={catalogOptions
                            .map((o) => ({ ...o, value: o.label }))
                            .filter((o) => o.value === it.item_name || (o.active && !items.some((x) => x.item_name === o.value)))}
                          maxOptions={60}
                          customLabel={(text) => `ใช้ "${text}" เป็นชื่อรายการ`}
                          placeholder="ระบุชื่อสินค้า / บริการ หรือเลือกจากคลังสินค้า..."
                        />
                      )}
                      {nameEmpty && !isProductMode && <FieldError error="กรุณาระบุชื่อสินค้า/บริการ" />}
                      {showStock && (
                        <span
                          className={`mt-1 inline-flex items-center gap-1 text-xs font-semibold ${
                            stock.status === 'enough'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : stock.status === 'partial'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                          }`}
                          title="สถานะสต็อกคงเหลือ (เช็กอัตโนมัติ ณ ตอนนี้ — ยังไม่เปิด PR และไม่แสดงใน PDF)"
                        >
                          <Warehouse className="h-3 w-3 shrink-0" />
                          {stock.status === 'enough'
                            ? `พร้อมเบิก (มี ${formatIntQty(stock.inStock)})`
                            : stock.status === 'partial'
                              ? `มี ${formatIntQty(stock.inStock)} • ขาด ${formatIntQty(stock.shortfall)}`
                              : stock.status === 'not_in_inventory'
                                ? `ไม่มีในคลัง • ขาด ${formatIntQty(stock.shortfall)}`
                                : `หมดสต็อก • ขาด ${formatIntQty(stock.shortfall)}`}
                        </span>
                      )}
                    </Cell>

                    <Cell label="จำนวน">
                      <input
                        type="number"
                        min="1"
                        step={isProductMode ? '1' : 'any'}
                        aria-label={`จำนวน รายการ ${idx + 1}`}
                        className={fieldErrorClass(qtyEmpty, `input ${CELL_INPUT}`)}
                        value={it.quantity}
                        onChange={(e) => updItem(idx, 'quantity', e.target.value)}
                      />
                    </Cell>

                    <Cell label="หน่วย">
                      <input
                        aria-label={`หน่วย รายการ ${idx + 1}`}
                        className="input !rounded-lg !px-2 !py-1.5 text-center"
                        value={it.unit}
                        onChange={(e) => updItem(idx, 'unit', e.target.value)}
                      />
                    </Cell>

                    {isProductMode && (
                      <Cell label="ต้นทุน/หน่วย">
                        <CurrencyInput
                          ariaLabel={`ต้นทุนต่อหน่วย รายการ ${idx + 1}`}
                          showScaleHelper={false}
                          className={fieldErrorClass(costOrPriceEmpty, '')}
                          value={it.base_cost}
                          onChange={(v) => updItem(idx, 'base_cost', v)}
                        />
                      </Cell>
                    )}

                    {isProductMode && (
                      <Cell label="กำไร/หน่วย">
                        <div className="flex items-start gap-2">
                          <input
                            type="number"
                            min="0"
                            step={profit.type === 'amount' ? '0.01' : '0.5'}
                            aria-label={`กำไร รายการ ${idx + 1}`}
                            className={`input ${CELL_INPUT} min-w-0 ${it.profit_type ? '!border-emerald-500 font-semibold' : ''}`}
                            title={it.profit_type ? 'กำไรเฉพาะแถวนี้' : 'ใช้กำไรเริ่มต้น แก้ได้เฉพาะแถวนี้'}
                            value={profit.value}
                            onChange={(e) => setLineProfit(idx, profit.type, e.target.value)}
                          />
                          <div role="radiogroup" aria-label={`หน่วยกำไร รายการ ${idx + 1}`} className="shrink-0 text-xs leading-none text-slate-600 dark:text-slate-300">
                            {[
                              ['percent', '%'],
                              ['amount', unitLabel],
                            ].map(([type, label]) => (
                              <label key={type} className="flex h-[18px] cursor-pointer items-center gap-1">
                                <input
                                  type="radio"
                                  name={`profit-type-${idx}`}
                                  className="h-3.5 w-3.5 cursor-pointer accent-emerald-600"
                                  checked={profit.type === type}
                                  onChange={() => switchLineProfitType(idx, type)}
                                />
                                {label}
                              </label>
                            ))}
                          </div>
                        </div>
                      </Cell>
                    )}

                    <Cell label={isProductMode ? 'ราคาขาย/หน่วย' : 'ราคา/หน่วย'}>
                      {isProductMode ? (
                        <span
                          className="flex h-9 items-center justify-end text-sm tabular-nums text-slate-800 dark:text-slate-200"
                          title="ราคาขายต่อหน่วย (ต้นทุน + กำไร ปัด 2 ตำแหน่ง)"
                        >
                          {baht(calc?.unitSellingPrice ?? 0)}
                        </span>
                      ) : (
                        <CurrencyInput
                          ariaLabel={`ราคาต่อหน่วย รายการ ${idx + 1}`}
                          showScaleHelper={false}
                          className={fieldErrorClass(costOrPriceEmpty, '')}
                          value={it.unit_price}
                          onChange={(v) => updItem(idx, 'unit_price', v)}
                        />
                      )}
                    </Cell>

                    {showLineDiscount && (
                      <Cell label="ลด %">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          aria-label={`ส่วนลด % รายการ ${idx + 1}`}
                          className={`input ${CELL_INPUT}`}
                          value={it.discount_percent}
                          onChange={(e) => updItem(idx, 'discount_percent', clampDiscount(e.target.value, 100))}
                        />
                      </Cell>
                    )}

                    <Cell label={`รวม (${currency})`}>
                      <span className="flex h-9 items-center justify-end text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {baht(calc?.lineTotal ?? 0)}
                      </span>
                    </Cell>

                    <div className="col-span-full flex h-9 items-center justify-end gap-1 xl:col-span-1">
                      {!isProductMode && (
                        <button
                          type="button"
                          onClick={() => updItem(idx, 'print_hidden', !it.print_hidden)}
                          aria-pressed={hidden}
                          aria-label={`ซ่อนจากใบพิมพ์ลูกค้า รายการ ${idx + 1}`}
                          title={hidden ? 'ลูกค้าไม่เห็นรายการนี้ (กดเพื่อแสดง)' : 'ลูกค้าเห็นรายการนี้ (กดเพื่อซ่อน)'}
                          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                          {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => updItem(idx, 'detailOpen', !it.detailOpen)}
                        aria-expanded={Boolean(it.detailOpen)}
                        aria-label={`รายละเอียด รายการ ${idx + 1}`}
                        title={it.detailOpen ? 'ซ่อนรายละเอียด' : 'เพิ่ม / แก้ไขรายละเอียด'}
                        className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-emerald-400 cursor-pointer"
                      >
                        {it.detailOpen ? <ChevronUp className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setItems(items.filter((_, i) => i !== idx))}
                        disabled={items.length === 1}
                        aria-label={`ลบ รายการ ${idx + 1}`}
                        title={items.length <= 1 ? 'รายการต้องมีอย่างน้อย 1 แถว' : 'ลบแถวนี้'}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {it.detailOpen ? (
                    <textarea
                      rows={3}
                      aria-label={`รายละเอียด รายการ ${idx + 1}`}
                      placeholder="รุ่น / สเปก / การรับประกัน (กด Enter ขึ้นบรรทัดใหม่ได้ แสดงในใบเสนอราคาและ PDF)"
                      className="input mt-2 xl:ml-10 xl:w-[calc(100%-2.5rem)]"
                      value={it.description || ''}
                      onChange={(e) => updItem(idx, 'description', e.target.value)}
                    />
                  ) : (
                    it.description?.trim() && (
                      <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400 xl:pl-10" title={it.description}>
                        {it.description.replace(/\s+/g, ' ')}
                      </p>
                    )
                  )}
                </div>
              )
            })}
                </>
              )
              if (!hasCategories) return <Fragment key="all">{body}</Fragment>
              const key = category ?? ''
              return (
                <CategoryCard
                  key={key}
                  no={groupIdx + 1}
                  name={groupName}
                  count={rows.length}
                  total={rows.reduce((sum, r) => sum + (lineTotals[r.idx]?.lineTotal || 0), 0)}
                  // ช่องที่กรอกไม่ครบต้องมองเห็น จึงไม่ให้พับตอนแจ้งเตือน
                  open={showItemErrors || !closedCards[key]}
                  onToggle={() => setClosedCards((prev) => ({ ...prev, [key]: !prev[key] }))}
                  leading={
                    <button
                      type="button"
                      onClick={() => toggleCategoryHidden(rows)}
                      aria-pressed={allHidden}
                      aria-label={`ซ่อนรายการในหมวด ${groupName} จากใบพิมพ์ลูกค้า`}
                      title={allHidden ? 'ลูกค้าไม่เห็นรายการในหมวดนี้ (กดเพื่อแสดง)' : 'ลูกค้าเห็นรายการในหมวดนี้ (กดเพื่อซ่อน)'}
                      className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      {allHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  }
                >
                  {body}
                  <div className="border-t border-slate-300 px-3 py-1 dark:border-slate-600">
                    <Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => addItemToCategory(category, rows)}>
                      เพิ่มรายการในหมวด
                    </Button>
                  </div>
                </CategoryCard>
              )
            })}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-300 px-3 py-1.5 dark:border-slate-600">
              <Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setItems([...items, { ...EMPTY_ITEM }])}>
                เพิ่มรายการ
              </Button>
              <span className="text-sm text-slate-500 dark:text-slate-400">
                {items.length} รายการ
                {isProductMode && (
                  <> · กำไรรวม <b className="tabular-nums text-emerald-700 dark:text-emerald-400">{baht(pricing.markupAmount)}</b> {unitLabel}</>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* การ์ดที่ 4: ภาษี และสรุปยอดเงิน */}
        <div className="space-y-3">
          {!isProductMode && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-sm text-amber-900 dark:text-amber-300">
              <div className="font-bold">ใบเสนอราคารับงาน (BOQ · QT-P)</div>
              <div className="text-xs mt-0.5">
                ใช้ราคาเสนอขายสุทธิจาก BOQ (Markup +{pricing.markupPercent}%) และไม่มีส่วนลดในเอกสาร
              </div>
            </div>
          )}

          {/* ภาษี และสรุปยอดเงิน (แยกเป็น 2 การ์ดคู่กันอ่านง่าย) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* การ์ดตั้งค่าภาษี */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <DollarSign className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>4. ภาษีมูลค่าเพิ่ม และหัก ณ ที่จ่าย</span>
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    ภาษีมูลค่าเพิ่ม (VAT) *
                  </label>
                  <Select
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-600 focus:ring-1 focus:ring-sky-600/20"
                    value={taxType}
                    onChange={(e) => setTaxType(e.target.value)}
                  >
                    <option value="vat_excluded">ราคาแยก VAT +7%</option>
                    <option value="vat_included">ราคารวม VAT 7% แล้ว</option>
                    <option value="vat_exempt">ไม่มี VAT</option>
                  </Select>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    หักภาษี ณ ที่จ่าย (WHT)
                  </label>
                  <WhtRateInput value={whtRate} onChange={setWhtRate} />
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                {taxType === 'vat_excluded'
                  ? 'ระบบจะนำยอดหลังหักส่วนลดมาคำนวณบวก VAT 7% เพิ่มเติมในใบเสนอราคาและใบวางบิล'
                  : taxType === 'vat_included'
                    ? 'ราคารายการสินค้ารวม VAT 7% ไว้แล้ว ระบบจะถอดมูลค่าก่อนภาษีให้อัตโนมัติ'
                    : 'เอกสารนี้ไม่คิดภาษีมูลค่าเพิ่ม (VAT 0%)'}
              </div>
            </div>

            {/* ฝั่งขวา: สรุปยอดเงินสุทธิ */}
            <div className="lg:col-span-5 space-y-3">
              {pricing.isBelowCost && (
                <div className="rounded-xl border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-950 dark:text-amber-200 flex items-start gap-2.5 shadow-2xs">
                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-rose-700 dark:text-rose-300">
                      คำเตือน: ราคาหลังหักส่วนลดต่ำกว่าต้นทุนรวม (-{baht(pricing.belowCostAmount)} {currency})
                    </div>
                    <div className="text-xs text-amber-900 dark:text-amber-300">
                      ระบบอนุญาตให้ออกใบได้โดยไม่ต้องขออนุมัติ แต่จะบันทึกผู้ออกใบเสนอราคา:{' '}
                      <strong className="underline">{profile?.full_name || salesPerson || 'ผู้ใช้งานปัจจุบัน'}</strong>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-sm space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">สรุปยอดเงิน (Summary)</span>
                  <span className="text-xs font-semibold text-slate-400">{currency}</span>
                </div>
                <div className="flex justify-between text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <span>ต้นทุนรวมภายใน (ไม่แสดงใน PDF):</span>
                  <span className="font-sans tabular-nums font-bold text-slate-700 dark:text-slate-200">
                    {baht(pricing.totalCost)} {currency}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>รวมเป็นเงินจากทุกบรรทัด (Subtotal):</span>
                  <span className="font-sans tabular-nums font-bold text-slate-800 dark:text-slate-100">
                    {baht(subtotal)} {currency}
                  </span>
                </div>
                {totalDiscount > 0 && (
                  <div className="flex justify-between text-rose-600 dark:text-rose-400">
                    <span>ส่วนลดรวม ({discountMode === 'whole_bill' ? 'ทั้งใบ' : 'ต่อรายการ'}):</span>
                    <span className="font-sans tabular-nums font-bold">- {baht(totalDiscount)} {currency}</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-100 border-t border-slate-100 dark:border-slate-800 pt-2">
                  <span>{taxType === 'vat_included' ? 'ราคาหลังหักส่วนลด (รวม VAT):' : 'ราคาหลังหักส่วนลด:'}</span>
                  <span className="font-sans tabular-nums font-bold">{baht(afterDiscount)} {currency}</span>
                </div>
                {taxType === 'vat_included' && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>มูลค่าสินค้าก่อนภาษี (Before VAT):</span>
                    <span className="font-sans tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                      {baht(amountBeforeVat)} {currency}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>ภาษีมูลค่าเพิ่ม (VAT {taxType === 'vat_exempt' ? '0' : '7'}%{taxType === 'vat_included' ? ' รวมในยอด' : ''}):</span>
                  <span className="font-sans tabular-nums text-emerald-600 dark:text-emerald-400 font-bold">
                    {taxType === 'vat_included' ? '' : '+ '}{baht(vatAmount)} {currency}
                  </span>
                </div>
                {whtParsed.rate > 0 && (
                  <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold">
                    <span>หักภาษี ณ ที่จ่าย ({whtParsed.rate}%):</span>
                    <span className="font-sans tabular-nums font-bold">{baht(whtAmount)} {currency}</span>
                  </div>
                )}
                <div className="flex justify-between font-extrabold text-base text-sky-900 dark:text-sky-300 border-t-2 border-sky-400 dark:border-sky-600 pt-3">
                  <span>ยอดเงินรวมทั้งสิ้น (Grand Total):</span>
                  <span className="font-sans tabular-nums text-lg">{baht(grandTotal)} {currency}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

      </fieldset>

      {/* การ์ด: แผนการชำระเงิน + จุดออกใบกำกับภาษี */}
      <div className="rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-sm space-y-3">
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-3">
          แผนการชำระเงิน
        </h2>
        <InstallmentPlanEditor
          value={paymentPlan}
          total={totalWithVat}
          locked={planLocked}
          lockedSeqs={billedSeqs}
          onChange={handlePlanChange}
        />
      </div>

      {/* การ์ดที่ 5: เงื่อนไข หมายเหตุ และลายเซ็น/ตราประทับ */}
      <div className="rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-purple-600 dark:text-purple-400" />
            <span>5. เงื่อนไข หมายเหตุ และลายเซ็น/เอกสารแนบ (Terms &amp; Attachments)</span>
          </h2>
          <span className="text-sm text-slate-400 font-mono">Signatures &amp; Files</span>
        </div>

        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3">
            <CollapsibleDetailField value={customerNotes} onChange={setCustomerNotes} addLabel="เพิ่มหมายเหตุ (แสดงให้ลูกค้าเห็น)" editLabel="หมายเหตุ (แสดงให้ลูกค้าเห็น)" placeholder="ระบุเงื่อนไขการส่งมอบ ชำระเงิน หรือการยืนราคา..." rows={3} />
          </div>

          <div className="rounded-xl border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/30 dark:bg-amber-950/15 p-3">
            <CollapsibleDetailField
              value={internalNotes}
              onChange={setInternalNotes}
              accent="amber"
              addLabel="เพิ่มโน้ตภายในบริษัท (ซ่อนจากลูกค้า)"
              editLabel="โน้ตภายในบริษัท (เฉพาะทีมงาน ไม่แสดงในเอกสารลูกค้า)"
              placeholder="บันทึกต้นทุนแฝง, ข้อตกลงพิเศษกับลูกค้า, หรือข้อสังเกตของทีมขาย..."
              rows={3}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          {/* ลายเซ็นอิเล็กทรอนิกส์และตราประทับ */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 bg-slate-50/60 dark:bg-slate-800/40 space-y-3">
            <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
              ลายเซ็นอิเล็กทรอนิกส์และตราประทับบริษัท
            </span>
            <div className="flex items-center gap-3">
              {signatureUrl ? (
                <div className="relative">
                  <R2Image
                    fileKey={signatureUrl}
                    alt="ลายเซ็น"
                    className="h-14 w-28 object-contain border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setSignatureUrl('')}
                    className="absolute -top-1.5 -right-1.5 rounded-full bg-rose-600 text-white w-5 h-5 text-xs flex items-center justify-center cursor-pointer shadow-xs hover:bg-rose-700"
                    title="ลบลายเซ็น"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <div className="h-14 w-28 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl flex items-center justify-center text-xs text-slate-400">
                  ยังไม่มีลายเซ็น
                </div>
              )}
              <div>
                <input
                  ref={sigInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleUploadFile(e, 'signature')}
                />
                <button
                  type="button"
                  onClick={() => sigInputRef.current?.click()}
                  className="btn-ghost !py-1 text-sm"
                  disabled={busy}
                >
                  {signatureUrl ? 'เปลี่ยนลายเซ็น' : 'อัปโหลดลายเซ็น/ตราประทับ'}
                </button>
                <p className="text-xs text-slate-400 mt-1">รองรับไฟล์ PNG โปร่งใส หรือ JPG</p>
              </div>
            </div>
          </div>

          {/* ช่องแนบไฟล์เอกสารทั่วไป (รูปภาพ, PDF, Excel) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 bg-slate-50/60 dark:bg-slate-800/40 space-y-3">
            <span className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
              แนบไฟล์เอกสารประกอบ (PDF, รูปภาพ, Excel)
            </span>
            <div className="flex items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.xlsx,.xls,.doc,.docx"
                className="hidden"
                onChange={(e) => handleUploadFile(e, 'attachment')}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-ghost !py-1 text-sm"
                disabled={busy}
              >
                เลือกไฟล์แนบ
              </button>
              {attachmentUrl && (
                <div className="flex items-center gap-1.5 text-sm text-sky-700 dark:text-sky-400">
                  <span>แนบแล้ว:</span>
                  <button
                    type="button"
                    onClick={() => openFile(attachmentUrl)}
                    className="underline font-semibold max-w-xs truncate hover:text-sky-900 dark:hover:text-sky-200 cursor-pointer text-left"
                  >
                    {attachmentName || 'ดูไฟล์แนบ'}
                  </button>
                </div>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1">เช่น สเปคสินค้า, BOQ ลูกค้า, หรือแบบร่างหน้างาน</p>
          </div>
        </div>
      </div>

      {/* แถบปุ่มบันทึกด้านล่าง (Bottom Action Bar) */}
      <div className="flex items-center justify-end gap-3 pt-3">
        <Link
          to="/quotations"
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
        >
          ยกเลิก
        </Link>
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-6 py-2.5 text-sm font-semibold shadow-md hover:shadow-lg transition cursor-pointer disabled:opacity-50"
        >
          <Check className="h-4 w-4" />
          <span>{busy ? 'กำลังบันทึก...' : 'บันทึกใบเสนอราคา'}</span>
        </button>
      </div>
    </div>
  )
}

