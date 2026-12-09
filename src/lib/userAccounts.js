// Calls the admin-users Edge Function (supabase/functions/admin-users).
const NOT_DEPLOYED = 'ยังเรียกฟังก์ชัน admin-users ไม่ได้ (อาจยังไม่ได้ deploy)'

export async function callAdminUsers(client, action, input = {}) {
  const { data, error } = await client.functions.invoke('admin-users', { body: { ...input, action } })
  if (!error) return data?.data
  // On an HTTP failure the client keeps the Response in error.context.
  let body = null
  try {
    body = await error.context.json()
  } catch {
    body = null
  }
  if (typeof body?.error === 'string') throw new Error(body.error)
  throw new Error(error.context?.status === 401 ? 'กรุณาเข้าสู่ระบบใหม่' : NOT_DEPLOYED)
}
