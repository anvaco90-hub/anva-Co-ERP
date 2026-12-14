import { useState } from 'react'
import Modal from '../../components/common/Modal'
import Button from '../../components/common/Button'
import { buildRdFile } from '../../lib/rdFile'
import { formatBaht } from '../../lib/accounting'

const USER_ID_KEY = 'anva_rd_user_id'

const download = (fileName, content) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}

/** Header values the app does not store, plus a check of the file before it is downloaded. */
export default function RdExportModal({ form, rows, company, year, month, onClose, onDownloaded }) {
  const [userId, setUserId] = useState(() => {
    try { return window.localStorage.getItem(USER_ID_KEY) || '' } catch { return '' }
  })
  const [formType, setFormType] = useState('0')
  const [sendNo, setSendNo] = useState('0')

  let file = null
  let error = ''
  try {
    file = buildRdFile({ form, rows, company, year, month, userId, formType, sendNo })
  } catch (err) {
    error = err.message
  }

  const handleDownload = () => {
    try { window.localStorage.setItem(USER_ID_KEY, userId.trim()) } catch { /* remembered only when storage allows */ }
    download(file.fileName, file.content)
    onClose()
    onDownloaded?.()
  }

  const field = (label, value, onChange, props) => (
    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
      {label}
      <input className="erp-field mt-1" value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </label>
  )

  return (
    <Modal onClose={onClose} size="sm" label="ส่งออกไฟล์ยื่นแบบ">
      <div className="p-5 space-y-3">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">ส่งออกไฟล์ยื่นแบบ (Format กลาง)</h3>
        {field('รหัสลงทะเบียนกรมสรรพากร (User ID)', userId, setUserId, { maxLength: 20 })}
        <div className="grid grid-cols-2 gap-3">
          {field('ยื่นเพิ่มเติมครั้งที่ (0 = ยื่นปกติ)', formType, setFormType, { type: 'number', min: 0, max: 99 })}
          {field('ครั้งที่ส่ง', sendNo, setSendNo, { type: 'number', min: 0, max: 99 })}
        </div>
        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {file && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
            <div className="font-mono text-xs break-all">{file.fileName}</div>
            <div>{file.count} ลำดับ · เงินได้ {formatBaht(file.totalBase)} · ภาษี {formatBaht(file.totalWht)}</div>
          </div>
        )}
        {file?.changes.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <div className="font-semibold">ไฟล์ห้ามมีอักขระพิเศษ จึงเปลี่ยนดังนี้</div>
            <ul className="max-h-32 overflow-y-auto">
              {file.changes.map((c, i) => <li key={i}>{c.documentNo}: {c.from} → {c.to}</li>)}
            </ul>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>ปิด</Button>
          <Button onClick={handleDownload} disabled={!file}>ดาวน์โหลด</Button>
        </div>
      </div>
    </Modal>
  )
}
