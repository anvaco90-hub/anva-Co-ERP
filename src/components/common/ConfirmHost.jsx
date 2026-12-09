import { useEffect, useState } from 'react'
import Button from './Button'
import { subscribeConfirm } from '../../lib/confirmDialog'

/** Renders the dialog behind confirmDialog(). Mount once near the app root. */
export default function ConfirmHost() {
  const [req, setReq] = useState(null)
  const [text, setText] = useState('')

  useEffect(() => subscribeConfirm((r) => {
    // a second request while one is open cancels the first rather than leaving its promise pending
    setReq((prev) => { prev?.resolve(prev.input ? null : false); return r })
    setText('')
  }), [])

  useEffect(() => {
    if (!req) return undefined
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
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg" className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 id="confirm-title" className="text-base font-bold">{req.title}</h3>
        <p id="confirm-msg" className="whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">{req.message}</p>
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
          <Button variant="secondary" onClick={() => close(false)}>{req.cancelLabel}</Button>
          <Button variant={req.danger ? 'danger' : 'primary'} autoFocus={!req.input} onClick={() => close(true)}>{req.confirmLabel}</Button>
        </div>
      </div>
    </div>
  )
}
