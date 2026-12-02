import { createClient } from '@supabase/supabase-js'

const env =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env
    : typeof process !== 'undefined'
    ? process.env
    : {}

const url = env?.VITE_SUPABASE_URL
const anonKey = env?.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  if (typeof window !== 'undefined') {
    console.error('ยังไม่ได้ตั้งค่า VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY ในไฟล์ .env')
  }
}

export const supabase = createClient(url || 'https://placeholder.supabase.co', anonKey || 'placeholder')
