import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import DocumentChain from '../common/DocumentChain'
import { buildDocumentChain } from '../../lib/documentChain'
import { loadDocumentChain } from '../../lib/documentChainData'
import { apByPoPath } from '../../lib/apLinks'

export const ApLink = () => (
  <Link
    to={apByPoPath()}
    className="text-sky-700 dark:text-sky-400 hover:underline font-bold"
    title="การชำระเงินดำเนินการที่โมดูลบัญชี (รายงานเจ้าหนี้ AP)"
  >
    ไปฝ่ายบัญชี (AP) →
  </Link>
)

/** ผัง 8 ขั้นบนหน้า PR / PO: โหลดข้อมูลใบเสนอราคาต้นทางเอง · refreshKey เปลี่ยนเมื่อสถานะหรือยอดรับของเปลี่ยน */
export default function PurchasingDocumentChain({ pr = null, po = null, knownPos = null, statusText, actions = {}, refreshKey = '' }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setError('')
    loadDocumentChain({ pr, po, knownPos })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message || String(e)))
    return () => {
      alive = false
    }
    // the rows themselves are new objects on every parent render
  }, [pr?.id, po?.id, refreshKey])

  if (error) return <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">โหลดผังขั้นตอนไม่สำเร็จ: {error}</p>
  if (!data) return <p className="text-sm text-slate-500 dark:text-slate-400">กำลังโหลดผังขั้นตอน...</p>

  const qtLink = data.quotation && (
    <Link
      to={`/quotations/${data.quotation.id}`}
      className="text-sky-700 dark:text-sky-400 hover:underline font-bold flex items-center gap-1"
    >
      <ExternalLink className="h-3 w-3" />
      <span>จัดการที่ใบเสนอราคา</span>
    </Link>
  )

  return (
    <DocumentChain
      steps={buildDocumentChain({ ...data, currentId: po?.id || pr?.id })}
      statusText={statusText}
      actions={{ sent: qtLink, approved: qtLink, deliver: qtLink, ar: qtLink, ...actions }}
    />
  )
}
