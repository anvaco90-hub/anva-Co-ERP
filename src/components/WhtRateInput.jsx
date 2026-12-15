import React from 'react'
import { FieldError, fieldErrorClass } from './FieldError'
import { parseWhtRate } from '../lib/whtRate'

const BASE = 'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 pr-8 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-600 focus:ring-1 focus:ring-sky-600/20'

export default function WhtRateInput({ id, value, onChange, disabled, className }) {
  const { error } = parseWhtRate(value)
  return (
    <div>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          placeholder="ไม่หัก"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={fieldErrorClass(!!error, `${className || BASE.replace(' pr-8', '')} pr-8`)}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-500">%</span>
      </div>
      <FieldError error={error} />
    </div>
  )
}
