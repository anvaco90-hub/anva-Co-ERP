import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp, ExternalLink } from 'lucide-react'
import Button from './Button'
import { toggleTicked } from '../../lib/cancelBlockers'

// the rest is behind "แสดงเพิ่มเติม", in a box that scrolls
const PREVIEW = 3

const depthOf = (items, item) => {
  let depth = 0
  for (let at = item.parentId; at; at = items.find((i) => i.id === at)?.parentId) depth++
  return depth
}

/**
 * Cancels a document together with the ones that block it (cancelBlockers.js). Rendered by ConfirmHost.
 * `canCancel` false = something must be handled first, so the list has links only. `onClose(true)` = cancelled.
 */
export default function CancelChainDialog({ subject, items, refusal, canCancel, reason: initialReason, onConfirm, onClose }) {
  const [ticked, setTicked] = useState(() => new Set())
  const [showAll, setShowAll] = useState(() => items.slice(PREVIEW).some((i) => i.locked))
  const [reason, setReason] = useState(initialReason || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lockedCount = items.filter((i) => i.locked).length
  const allTicked = items.length > 0 && ticked.size === items.length

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      await onConfirm(reason.trim(), [...ticked])
      onClose(true)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  const toggleAll = () => {
    setTicked(allTicked ? new Set() : new Set(items.map((i) => i.id)))
    if (!allTicked) setShowAll(true) // nothing gets ticked out of sight
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="chain-title" aria-describedby="chain-msg" className="max-h-[92vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 id="chain-title" className="text-base font-bold">{canCancel ? 'ยกเลิกพร้อมเอกสารที่ติดอยู่' : 'ยังยกเลิกไม่ได้'}</h3>
        <p id="chain-msg" className="text-sm text-slate-700 dark:text-slate-300">
          <mark className="rounded bg-emerald-100 px-1 font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">{subject}</mark>{' '}
          {canCancel
            ? 'ติดเอกสารด้านล่าง ติ๊กให้ครบแล้วกดยืนยัน ระบบจะยกเลิกให้พร้อมกันทั้งหมด กดเลขที่เพื่อเปิดดูในแท็บใหม่'
            : lockedCount > 0
              ? `มี ${lockedCount} รายการที่ต้องจัดการเองก่อน กดเพื่อเปิดในแท็บใหม่ เสร็จแล้วกลับมากดยกเลิกอีกครั้ง`
              : 'ยกเลิกไม่ได้เพราะเหตุผลด้านล่าง'}
        </p>
        {refusal && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{refusal}</p>}

        {items.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700">
            {canCancel && (
              <label className="flex cursor-pointer items-center gap-2 border-b border-slate-200 px-3 py-2 text-sm font-semibold dark:border-slate-700">
                <input type="checkbox" checked={allTicked} disabled={busy} onChange={toggleAll} className="h-4 w-4 accent-emerald-600" />
                เลือกทั้งหมด
                <span className="ml-auto font-normal text-slate-500 dark:text-slate-400">เลือกแล้ว {ticked.size}/{items.length}</span>
              </label>
            )}
            <ul className={`space-y-2 px-3 py-2 text-sm ${showAll ? 'max-h-60 overflow-y-auto' : ''}`}>
              {(showAll ? items : items.slice(0, PREVIEW)).map((i) => (
                <li key={i.id} className="flex items-start gap-2" style={{ paddingLeft: `${depthOf(items, i) * 1.25}rem` }}>
                  {canCancel && (
                    <input type="checkbox" aria-label={`ยกเลิก ${i.text}`} checked={ticked.has(i.id)} disabled={busy}
                      onChange={() => setTicked((t) => toggleTicked(items, t, i.id))} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600" />
                  )}
                  <div>
                    {i.to ? (
                      <Link to={i.to} target="_blank" rel="noopener" className="font-semibold text-sky-700 hover:underline dark:text-sky-400">
                        {i.text} <ExternalLink size={12} className="inline" aria-label="เปิดในแท็บใหม่" />
                      </Link>
                    ) : i.text}
                    {i.note && <p className="text-xs text-amber-700 dark:text-amber-400">{i.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
            {items.length > PREVIEW && (
              <button type="button" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}
                className="flex w-full items-center justify-center gap-1 border-t border-slate-200 py-1.5 text-sm font-semibold text-emerald-700 hover:underline dark:border-slate-700 dark:text-emerald-400">
                {showAll ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                {showAll ? 'แสดงน้อยลง' : `แสดงเพิ่มเติม (อีก ${items.length - PREVIEW} รายการ)`}
              </button>
            )}
          </div>
        )}

        {canCancel && (
          <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">
            เหตุผลการยกเลิก (ใช้กับทุกใบ)
            <textarea rows={2} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} className="input mt-1 resize-none" />
          </label>
        )}
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" autoFocus disabled={busy} onClick={() => onClose(false)}>ปิด</Button>
          {canCancel && <Button variant="danger" loading={busy} disabled={busy || !allTicked || !reason.trim()} onClick={confirm}>ยืนยันยกเลิก</Button>}
        </div>
      </div>
    </div>
  )
}
