import { useEffect, useState } from 'react'
import { fromRow, getCompanyProfile } from '../lib/companyProfile'

/** Company identity for headers and print documents; blank fields until loaded or if not filled in. */
export function useCompanyProfile() {
  const [profile, setProfile] = useState(() => fromRow(null))
  useEffect(() => {
    let alive = true
    getCompanyProfile()
      .then((p) => alive && setProfile(p))
      .catch((err) => console.warn('โหลดข้อมูลบริษัทไม่สำเร็จ (รัน migration 146 แล้วหรือยัง):', err.message))
    return () => {
      alive = false
    }
  }, [])
  return profile
}
