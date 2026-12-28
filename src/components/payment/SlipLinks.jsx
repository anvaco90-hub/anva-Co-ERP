import { Paperclip } from 'lucide-react'
import { openFile } from '../../lib/files'
import { toast } from '../../lib/toast'

// Opens the slips stored on one payment_transactions row; renders nothing when there are none.
export default function SlipLinks({ keys }) {
  const slips = Array.isArray(keys) ? keys.filter(Boolean) : []
  return slips.map((key, i) => (
    <button
      key={key}
      type="button"
      onClick={() => openFile(key).catch((e) => toast(e.message))}
      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
    >
      <Paperclip className="h-3.5 w-3.5" />
      ดูสลิป{slips.length > 1 ? ` ${i + 1}` : ''}
    </button>
  ))
}
