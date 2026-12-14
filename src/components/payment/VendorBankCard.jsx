import { useState } from 'react'
import { Building2 } from 'lucide-react'

/** 2. การ์ดแสดงข้อมูลบัญชีธนาคารคู่ค้า (Auto-fetched & Editable Bank Details) */
export default function VendorBankCard({ vendorBank, setVendorBank, fetchingBank, contactName }) {
  const [isEditingVendorBank, setIsEditingVendorBank] = useState(false)

  return (
    <div className="rounded-xl border border-slate-200 bg-sky-50/40 p-3 space-y-2 dark:border-slate-700">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-bold text-sky-950 text-sm">
          <Building2 className="h-4 w-4 text-sky-700" />
          <span>ข้อมูลบัญชีธนาคารผู้รับเงิน (ของคู่ค้า / {contactName})</span>
        </div>
        <div className="flex items-center gap-2">
          {fetchingBank && <span className="text-xs text-sky-600">กำลังโหลด...</span>}
          <button
            type="button"
            onClick={() => setIsEditingVendorBank(!isEditingVendorBank)}
            className="text-xs font-semibold text-sky-700 hover:text-sky-900 underline cursor-pointer"
          >
            {isEditingVendorBank ? 'บันทึก/ซ่อนฟอร์ม' : 'แก้ไขข้อมูลบัญชีคู่ค้า'}
          </button>
        </div>
      </div>

      {isEditingVendorBank ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-white p-2.5 rounded-lg border border-sky-200 dark:bg-slate-900">
          <div>
            <label className="text-xs font-bold text-slate-500 block mb-0.5 dark:text-slate-400">ธนาคาร & สาขา</label>
            <input
              type="text"
              value={vendorBank.bank_name}
              onChange={(e) => setVendorBank({ ...vendorBank, bank_name: e.target.value })}
              className="w-full p-1.5 border border-slate-300 rounded text-sm dark:border-slate-700"
              placeholder="เช่น ธนาคารกสิกรไทย"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 block mb-0.5 dark:text-slate-400">เลขที่บัญชีธนาคาร</label>
            <input
              type="text"
              value={vendorBank.bank_account_no}
              onChange={(e) => setVendorBank({ ...vendorBank, bank_account_no: e.target.value })}
              className="w-full p-1.5 border border-slate-300 rounded text-sm font-mono font-bold dark:border-slate-700"
              placeholder="เช่น 098-2-34567-8"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 block mb-0.5 dark:text-slate-400">ชื่อบัญชีผู้รับ</label>
            <input
              type="text"
              value={vendorBank.bank_account_name}
              onChange={(e) => setVendorBank({ ...vendorBank, bank_account_name: e.target.value })}
              className="w-full p-1.5 border border-slate-300 rounded text-sm font-semibold dark:border-slate-700"
              placeholder="เช่น บจก. คู่ค้า"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 block mb-0.5 dark:text-slate-400">พร้อมเพย์ (PromptPay)</label>
            <input
              type="text"
              value={vendorBank.promptpay_no}
              onChange={(e) => setVendorBank({ ...vendorBank, promptpay_no: e.target.value })}
              className="w-full p-1.5 border border-slate-300 rounded text-sm font-mono font-semibold dark:border-slate-700"
              placeholder="เช่น 0105566088991"
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-white p-2.5 rounded-lg border border-sky-100 dark:bg-slate-900">
          <div>
            <span className="text-slate-400 text-xs block dark:text-slate-500">ธนาคาร & สาขา</span>
            <span className="font-bold text-slate-900 dark:text-slate-100">{vendorBank.bank_name || 'ธนาคารกสิกรไทย'}</span>
          </div>
          <div>
            <span className="text-slate-400 text-xs block dark:text-slate-500">เลขที่บัญชีธนาคาร</span>
            <span className="font-mono font-extrabold text-sky-800 tracking-wider">
              {vendorBank.bank_account_no || '098-2-34567-8'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 text-xs block dark:text-slate-500">ชื่อบัญชี</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">{vendorBank.bank_account_name || contactName}</span>
          </div>
          <div>
            <span className="text-slate-400 text-xs block dark:text-slate-500">พร้อมเพย์ (PromptPay)</span>
            <span className="font-mono font-semibold text-purple-800">
              {vendorBank.promptpay_no || '0105566088991'}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
