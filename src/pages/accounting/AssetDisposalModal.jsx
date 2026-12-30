import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { rpcErrorText } from '../../lib/rpcErrors'
import { computeAssetDisposal } from '../../lib/assetManagementUtils'
import Modal from '../../components/common/Modal'
import Button from '../../components/common/Button'
import CurrencyInput from '../../components/CurrencyInput'
import SearchableSelect from '../../components/SearchableSelect'

const optionsOf = (accounts, category) =>
  accounts
    .filter((a) => a.account_category === category)
    .map((a) => ({ value: a.id, label: a.account_name_th || a.account_code, badge: a.account_code, keywords: `${a.account_code} ${a.account_name_th || ''}` }))

/** Disposal of one asset: date, sale price and the accounts to book. The journal is made by the RPC dispose_asset (205). */
export default function AssetDisposalModal({ asset, postings, accounts, onClose, onDone }) {
  const [date, setDate] = useState(localToday())
  const [proceeds, setProceeds] = useState('')
  const [invoiced, setInvoiced] = useState(false) // the INV booked the money and a revenue: move that revenue out instead
  const [moneyAccountId, setMoneyAccountId] = useState('')
  const [salesAccountId, setSalesAccountId] = useState('')
  const [gainAccountId, setGainAccountId] = useState('')
  const [lossAccountId, setLossAccountId] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const sale = Number(proceeds) || 0
  const calc = useMemo(() => computeAssetDisposal(asset, postings, date, sale), [asset, postings, date, sale])
  const isGain = calc.result > 0
  const resultAccountId = isGain ? gainAccountId : lossAccountId
  const saleAccountId = invoiced ? salesAccountId : moneyAccountId
  const ready = date && (sale === 0 || saleAccountId) && (calc.result === 0 || resultAccountId)

  const submit = async (e) => {
    e.preventDefault()
    if (!ready || saving) return
    setSaving(true)
    setError('')
    const { data, error: rpcErr } = await supabase.rpc('dispose_asset', {
      p_asset_id: asset.id,
      p_date: date,
      p_cost: calc.cost,
      p_accumulated: calc.postedAccumulated,
      p_depreciation: calc.catchUp,
      p_posting_count: calc.postingCount,
      p_proceeds: sale,
      p_proceeds_account_id: sale > 0 ? saleAccountId : null,
      p_result_account_id: calc.result === 0 ? null : resultAccountId,
    })
    setSaving(false)
    if (rpcErr) return setError(rpcErrorText(rpcErr))
    onDone(data)
  }

  const rows = [
    ['ราคาทุน', calc.cost],
    ['ค่าเสื่อมสะสมที่ลงบัญชีแล้ว', calc.postedAccumulated],
    ['ค่าเสื่อมที่จะลงเพิ่มถึงวันจำหน่าย', calc.catchUp],
    ['มูลค่าตามบัญชี ณ วันจำหน่าย', calc.netBookValue],
  ]

  return (
    <Modal onClose={saving ? undefined : onClose} size="sm" labelledBy="asset-disposal-title">
      <form onSubmit={submit} className="space-y-3 p-4 text-sm text-slate-700 dark:text-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="asset-disposal-title" className="text-base font-bold text-slate-900 dark:text-slate-100">จำหน่ายสินทรัพย์</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">{asset.asset_code} {asset.asset_name}</p>
          </div>
          <button type="button" aria-label="ปิด" onClick={onClose} disabled={saving} className="cursor-pointer text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="disposal-date" className="mb-1 block font-semibold">วันที่จำหน่าย *</label>
            <input id="disposal-date" type="date" required max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} className="erp-field" />
          </div>
          <div>
            <label htmlFor="disposal-proceeds" className="mb-1 block font-semibold">ราคาขายก่อน VAT</label>
            <CurrencyInput id="disposal-proceeds" value={proceeds} onChange={setProceeds} showScaleHelper={false} />
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">ทิ้งหรือตัดจำหน่าย ให้เว้นว่าง</p>
          </div>
        </div>

        <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-700">
          {rows.map(([label, amount]) => (
            <div key={label} className="flex justify-between gap-3 py-1.5">
              <dt>{label}</dt>
              <dd className="tabular-nums">{baht(amount)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 py-1.5 font-bold">
            <dt>{isGain ? 'กำไรจากการจำหน่าย' : 'ขาดทุนจากการจำหน่าย'}</dt>
            <dd className={`tabular-nums ${isGain ? 'text-emerald-600' : calc.result < 0 ? 'text-rose-600' : ''}`}>{baht(Math.abs(calc.result))}</dd>
          </div>
        </dl>

        {sale > 0 && (
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 font-semibold">
              <input type="checkbox" checked={invoiced} onChange={(e) => setInvoiced(e.target.checked)} />
              ออกใบกำกับภาษี (INV) ของการขายนี้แล้ว
            </label>
            <div>
              <label htmlFor="disposal-money" className="mb-1 block font-semibold">{invoiced ? 'บัญชีรายได้ที่ INV ลงไว้ *' : 'บัญชีรับเงิน *'}</label>
              <SearchableSelect
                key={invoiced ? 'sales' : 'money'}
                id="disposal-money"
                options={optionsOf(accounts, invoiced ? 'Revenue' : 'Asset')}
                value={saleAccountId}
                onChange={invoiced ? setSalesAccountId : setMoneyAccountId}
                placeholder={invoiced ? 'เลือกบัญชีรายได้' : 'เงินสด ธนาคาร หรือลูกหนี้'}
              />
            </div>
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {invoiced
                ? 'INV ลงเงินรับและภาษีขายแล้ว รายการนี้จะหักรายได้ขายออก เหลือเฉพาะกำไรหรือขาดทุนจริง'
                : 'ถ้าการขายมี VAT ให้ออก INV ก่อน แล้วติ๊กช่องด้านบน ไม่อย่างนั้นเงินรับจะลงซ้ำ'}
            </p>
          </div>
        )}
        {calc.result !== 0 && (
          <div>
            <label htmlFor="disposal-result" className="mb-1 block font-semibold">{isGain ? 'บัญชีกำไรจากการจำหน่าย (หมวดรายได้) *' : 'บัญชีขาดทุนจากการจำหน่าย (หมวดค่าใช้จ่าย) *'}</label>
            <SearchableSelect
              key={isGain ? 'gain' : 'loss'}
              id="disposal-result"
              options={optionsOf(accounts, isGain ? 'Revenue' : 'Expense')}
              value={resultAccountId}
              onChange={isGain ? setGainAccountId : setLossAccountId}
              placeholder="เลือกบัญชี"
            />
          </div>
        )}
        {error && <p role="alert" className="text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>ปิด</Button>
          <Button type="submit" size="sm" loading={saving} disabled={!ready}>จำหน่ายและลงบัญชี</Button>
        </div>
      </form>
    </Modal>
  )
}
