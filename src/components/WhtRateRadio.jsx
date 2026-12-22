import { useState } from 'react'
import WhtRateInput from './WhtRateInput'
import { RADIO, RADIO_LABEL } from '../lib/formChoices'

/** WHT as radios: none, the common rates, or a typed rate. value is the same input string WhtRateInput uses ('' = none). */
export default function WhtRateRadio({ name = 'wht-rate', rates = ['3'], value, onChange }) {
  const [custom, setCustom] = useState(() => value !== '' && !rates.includes(String(value)))
  const pick = (v) => { setCustom(false); onChange(v) }
  return (
    <div role="radiogroup" aria-label="หัก ณ ที่จ่าย" className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1.5">
      <label className={RADIO_LABEL}>
        <input type="radio" name={name} className={RADIO} checked={!custom && value === ''} onChange={() => pick('')} /> ไม่หัก
      </label>
      {rates.map((r) => (
        <label key={r} className={RADIO_LABEL}>
          <input type="radio" name={name} className={RADIO} checked={!custom && String(value) === r} onChange={() => pick(r)} /> {r}%
        </label>
      ))}
      <label className={RADIO_LABEL}>
        <input type="radio" name={name} className={RADIO} checked={custom} onChange={() => setCustom(true)} /> กำหนดเอง
      </label>
      {custom && <div className="w-24"><WhtRateInput value={value} onChange={onChange} /></div>}
    </div>
  )
}
