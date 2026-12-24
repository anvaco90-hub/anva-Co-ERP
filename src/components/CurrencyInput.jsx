import React, { useState, useEffect, useRef } from 'react'
import { getThaiDigitScale, formatWithCommas, parseNumberFromCommas } from '../lib/accounting'

/**
 * CurrencyInput - ช่องกรอกตัวเลขการเงินพร้อมระบบบอกหน่วยหลัก (Digit Scale) และจุลภาคคั่นหลักพัน
 * ป้องกันการกรอกเลขศูนย์ (0) ขาดหรือเกิน เช่น 100,000 (หลักแสน) vs 1,000,000 (หลักล้าน)
 *
 * @param {string|number} value - ค่าตัวเลขดิบ (เช่น 100000 หรือ "")
 * @param {function} onChange - ฟังก์ชันส่งค่าตัวเลขดิบกลับไป (เช่น "100000")
 * @param {string} placeholder - ตัวอย่างข้อความ (ค่าเริ่มต้น "0.00")
 * @param {'sky'|'emerald'|'amber'|'rose'|'slate'} color - โทนสีของกรอบและป้ายบอกหลัก
 * @param {boolean} showScaleHelper - แสดงป้ายบอกหลักด้านล่างหรือไม่ (ค่าเริ่มต้น true)
 * @param {boolean} allowNegative - อนุญาตให้ใส่ค่าติดลบหรือไม่
 * @param {string} className - คลาสตกแต่งเพิ่มเติม
 * @param {number} maxDecimals - ทศนิยมสูงสุดที่กรอกและแสดง (ค่าเริ่มต้น 2 เท่ากับที่ฐานข้อมูลเก็บ)
 */
export default function CurrencyInput({
  value = '',
  onChange,
  placeholder = '0.00',
  color = 'sky',
  showScaleHelper = true,
  allowNegative = false,
  className = '',
  disabled = false,
  required = false,
  name,
  id,
  min,
  max,
  maxDecimals = 2,
  ariaLabel,
}) {
  const [isFocused, setIsFocused] = useState(false)
  const [displayVal, setDisplayVal] = useState('')
  const inputRef = useRef(null)

  // แปลงค่า raw value ให้มีจุลภาคแสดงในช่องกรอก
  useEffect(() => {
    if (value === '' || value === null || value === undefined) {
      setDisplayVal('')
      return
    }
    const clean = String(value).replace(/,/g, '')
    // หากกำลังพิมพ์อยู่ ไม่บังคับเติม .00 เพื่อไม่ให้รบกวนการพิมพ์
    if (isFocused) {
      setDisplayVal(formatWithCommas(clean, true))
    } else {
      const num = Number(clean)
      if (!isNaN(num)) {
        setDisplayVal(
          num.toLocaleString('th-TH', {
            minimumFractionDigits: 2,
            maximumFractionDigits: maxDecimals,
          })
        )
      } else {
        setDisplayVal(clean)
      }
    }
  }, [value, isFocused, maxDecimals])

  const handleInputChange = (e) => {
    let inputVal = e.target.value

    // กรองอักขระที่ไม่ใช่ตัวเลข จุดทศนิยม หรือเครื่องหมายลบ
    let sanitized = inputVal.replace(/[^0-9.-]/g, '')
    if (!allowNegative) {
      sanitized = sanitized.replace(/-/g, '')
    }

    // อนุญาตให้มีจุดทศนิยมได้เพียงจุดเดียว
    const parts = sanitized.split('.')
    if (parts.length > 2) {
      sanitized = `${parts[0]}.${parts.slice(1).join('')}`
    }

    // จำกัดทศนิยมไม่เกิน maxDecimals ตำแหน่ง
    if (parts.length === 2 && parts[1].length > maxDecimals) {
      sanitized = `${parts[0]}.${parts[1].slice(0, maxDecimals)}`
    }

    // จัดรูปแบบแสดงผลพร้อมจุลภาค
    const formatted = formatWithCommas(sanitized, true)
    setDisplayVal(formatted)

    // ส่งค่าตัวเลขดิบกลับไปให้ parent component
    const rawVal = parseNumberFromCommas(sanitized)
    if (onChange) {
      onChange(rawVal)
    }
  }

  const handleBlur = (e) => {
    setIsFocused(false)
    const rawVal = parseNumberFromCommas(e.target.value)
    if (rawVal !== '' && !isNaN(Number(rawVal))) {
      const num = Number(rawVal)
      const formatted = num.toLocaleString('th-TH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: maxDecimals,
      })
      setDisplayVal(formatted)
      if (onChange && Number(value) !== num) {
        onChange(String(num))
      }
    }
  }

  const handleFocus = () => {
    setIsFocused(true)
  }

  // คำนวณหลักตัวเลข (Digit Scale) เช่น หลักแสน, หลักล้าน
  const numVal = Number(parseNumberFromCommas(value || displayVal))
  const scaleInfo = getThaiDigitScale(numVal)
  const hasValue = !isNaN(numVal) && numVal > 0

  const colorStyles = {
    sky: {
      focus: 'focus:border-sky-500 focus:ring-1 focus:ring-sky-500',
      badge: 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800',
      text: 'text-sky-900 dark:text-sky-200',
    },
    emerald: {
      focus: 'focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500',
      badge: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      text: 'text-emerald-900 dark:text-emerald-200',
    },
    amber: {
      focus: 'focus:border-amber-500 focus:ring-1 focus:ring-amber-500',
      badge: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      text: 'text-amber-900 dark:text-amber-200',
    },
    rose: {
      focus: 'focus:border-rose-500 focus:ring-1 focus:ring-rose-500',
      badge: 'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
      text: 'text-rose-900 dark:text-rose-200',
    },
    slate: {
      focus: 'focus:border-slate-500 focus:ring-1 focus:ring-slate-500',
      badge: 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700',
      text: 'text-slate-900 dark:text-slate-200',
    },
  }[color] || colorStyles.sky

  return (
    <div className="relative w-full">
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        name={name}
        id={id}
        aria-label={ariaLabel}
        required={required}
        disabled={disabled}
        min={min}
        max={max}
        placeholder={placeholder}
        value={displayVal}
        onChange={handleInputChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={`w-full px-2.5 py-1.5 text-sm border border-slate-300 dark:border-slate-600 rounded-lg text-right font-mono font-bold bg-white dark:bg-slate-800 tabular-nums shadow-2xs transition ${colorStyles.focus} ${className}`}
      />

      {/* ป้ายบอกหน่วยหลัก (Digit Scale Helper) แสดงแบบ Real-time เมื่อมีค่าหรือโฟกัส */}
      {showScaleHelper && (hasValue || isFocused) && (
        <div className="mt-1 flex items-center justify-between gap-1 text-xs leading-tight select-none animate-in fade-in">
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-bold border shadow-2xs ${colorStyles.badge}`}
          >
            <span>{hasValue ? scaleInfo.scaleName : '0.00 บาท'}</span>
          </span>
          {hasValue && (
            <span
              className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate max-w-[120px] text-right"
              title={scaleInfo.bahtText}
            >
              {scaleInfo.bahtText}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
