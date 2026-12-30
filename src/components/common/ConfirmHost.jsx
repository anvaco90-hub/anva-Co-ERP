import { useEffect, useState } from 'react'
import Button from './Button'
import CancelChainDialog from './CancelChainDialog'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp, ExternalLink, X } from 'lucide-react'
import { subscribeConfirm, splitSubject } from '../../lib/confirmDialog'

// long detail lists (e.g. every doc blocking a delete) show this many, the rest behind "แสดงทั้งหมด"
const DETAILS_PREVIEW = 6

/** A detail line: plain text, or { text, to } = a document that opens in a new tab. */
function Detail({ item }) {
  if (typeof item === 'string') return item
  if (!item.to) return item.text
  return (
    <Link to={item.to} target="_blank" rel="noopener" className="font-semibold text-sky-700 hover:underline dark:text-sky-400">
      {item.text} <ExternalLink size={12} className="inline" aria-label="เปิดในแท็บใหม่" />
    </Link>
  )
}

/** Renders the dialog behind confirmDialog(). Mount once near the app root. */
export default function ConfirmHost() {
  const [req, setReq] = useState(null)
  const [text, setText] = useState('')
  const [showAll, setShowAll] = useState(false)

  useEffect(() => subscribeConfirm((r) => {
    // a second request while one is open cancels the first rather than leaving its promise pending
    setReq((prev) => { prev?.resolve(prev.input ? null : false); return r })
    setText('')
    setShowAll(false)
  }), [])

  useEffect(() => {
    if (!req || req.chain) return undefined // CancelChainDialog handles its own Escape
    const onKey = (e) => { if (e.key === 'Escape') close(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [req]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = (ok) => {
    // prompt mode resolves the text (null = cancelled); confirm mode resolves a boolean
    req.resolve(req.input ? (ok ? text : null) : ok)
    setReq(null)
  }

  if (!req) return null
  if (req.chain) return <CancelChainDialog key={req.key} {...req.chain} onClose={close} />
  const parts = splitSubject(req.message, req.subject)
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg" className="relative w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        {req.subject && (
          <button type="button" aria-label="ปิด" onClick={() => close(false)} className="absolute right-3 top-3 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800">
            <X size={16} />
          </button>
        )}
        <h3 id="confirm-title" className="text-base font-bold">{req.title}</h3>
        <p id="confirm-msg" className="whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">
          {parts.length === 3 ? (
            <>{parts[0]}<mark className="rounded bg-emerald-100 px-1 font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">“{parts[1]}”</mark>{parts[2]}</>
          ) : req.message}
        </p>
        {req.details && (
          <div>
            <ul className={`list-disc space-y-0.5 pl-5 text-sm text-slate-600 dark:text-slate-400 ${showAll ? 'max-h-72 overflow-y-auto pr-1' : ''}`}>
              {(showAll ? req.details : req.details.slice(0, DETAILS_PREVIEW)).map((d, i) => <li key={i}><Detail item={d} /></li>)}
            </ul>
            {req.details.length > DETAILS_PREVIEW && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                aria-expanded={showAll}
                className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
              >
                {showAll ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                {showAll ? 'แสดงน้อยลง' : `แสดงทั้งหมด (อีก ${req.details.length - DETAILS_PREVIEW} รายการ)`}
              </button>
            )}
          </div>
        )}
        {req.input && (
          <textarea
            rows={3}
            autoFocus
            aria-labelledby="confirm-msg"
            className="input resize-none"
            placeholder={req.input.placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => close(false)}>{req.alertOnly ? 'ปิด' : req.cancelLabel}</Button>
          {!req.alertOnly && <Button variant={req.danger ? 'danger' : 'primary'} autoFocus={!req.input} onClick={() => close(true)}>{req.confirmLabel}</Button>}
        </div>
      </div>
    </div>
  )
}
