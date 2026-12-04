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

// PostgREST ตัดผลลัพธ์ที่ 1000 แถวเงียบๆ ใช้กับ query ที่ต้องได้ครบ (aging, GL, dashboard)
// makeQuery ต้องคืน query builder ใหม่ทุกครั้ง (ยังไม่ await) ใส่ .order(...) มาเองได้ ฟังก์ชันนี้เติม order(orderBy) ไว้ท้ายเพื่อให้การแบ่งหน้านิ่ง
// ตารางต้องมีคอลัมน์ id: ถ้าไม่มี (view, aggregate) ให้ส่ง orderBy เป็นคอลัมน์ที่ไม่ซ้ำ หรือ null เมื่อ query จัดเรียงเองแล้ว
export async function fetchAll(makeQuery, pageSize = 1000, orderBy = 'id') {
  const all = []
  for (let from = 0; ; from += pageSize) {
    let q = makeQuery()
    if (orderBy) q = q.order(orderBy, { ascending: true })
    const { data, error } = await q.range(from, from + pageSize - 1)
    if (error) return { data: null, error }
    all.push(...(data || []))
    if (!data || data.length < pageSize) return { data: all, error: null }
  }
}
