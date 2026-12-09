// Employee account management for the HR page. Deploy as the Edge Function "admin-users" together with rules.js.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// The service role bypasses row level security, so every request passes rules.js first.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { checkRequest, profilePatch } from './rules.js'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
const env = (name: string) => Deno.env.get(name)!
const noSession = { persistSession: false, autoRefreshToken: false }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply({ error: 'รองรับเฉพาะ POST' }, 405)
  try {
    // Who is calling: taken from the token, never from the request body.
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const asCaller = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
      auth: noSession,
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data: session } = await asCaller.auth.getUser(token)
    if (!session?.user) return reply({ error: 'กรุณาเข้าสู่ระบบใหม่' }, 401)
    // null for an inactive account
    const { data: callerRole, error: roleError } = await asCaller.rpc('get_my_role')
    if (roleError) throw roleError

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return reply({ error: 'คำขอไม่ถูกต้อง' }, 400)
    const { action, ...input } = body

    const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: noSession })

    let target = null
    if ((action === 'update' || action === 'reset_password') && typeof input.id === 'string') {
      const { data, error } = await admin.from('profiles').select('id, role').eq('id', input.id).maybeSingle()
      if (error && error.code !== '22P02') throw error // 22P02: the id is not a uuid
      target = data
    }

    const refused = checkRequest({ callerId: session.user.id, callerRole, action, input, target })
    if (refused) return reply({ error: refused.error }, refused.status)

    if (action === 'list') {
      // shortcut: first 1000 accounts only, page through when the company outgrows it
      const { data: users, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
      if (error) throw error
      const { data: profiles, error: profileError } = await admin.from('profiles').select('id, full_name, role, is_active')
      if (profileError) throw profileError
      const byId = new Map(profiles.map((p) => [p.id, p]))
      return reply({
        data: users.users.map((u) => ({
          id: u.id,
          email: u.email,
          full_name: byId.get(u.id)?.full_name ?? '',
          role: byId.get(u.id)?.role ?? null,
          is_active: byId.get(u.id)?.is_active ?? false,
          last_sign_in_at: u.last_sign_in_at ?? null,
        })),
      })
    }

    if (action === 'create') {
      const { data: created, error } = await admin.auth.admin.createUser({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        email_confirm: true,
        user_metadata: { full_name: input.full_name.trim() },
      })
      if (error) {
        const taken = error.code === 'email_exists' || /already (been )?registered/i.test(error.message)
        return reply({ error: taken ? 'อีเมลนี้มีบัญชีอยู่แล้ว' : `สร้างบัญชีไม่สำเร็จ: ${error.message}` }, 400)
      }
      // upsert: the handle_new_user trigger is missing on some databases, and where it exists the row is already there.
      const id = created.user.id
      const { error: profileError } = await admin
        .from('profiles')
        .upsert({ id, ...profilePatch(input), is_active: true })
      if (profileError) {
        await admin.auth.admin.deleteUser(id) // do not leave a half-made account behind
        throw profileError
      }
      return reply({ data: { id } })
    }

    if (action === 'update') {
      const { error } = await admin.from('profiles').update(profilePatch(input)).eq('id', target!.id)
      if (error) throw error
      return reply({ data: { id: target!.id } })
    }

    const { error } = await admin.auth.admin.updateUserById(target!.id, { password: input.password })
    if (error) return reply({ error: `ตั้งรหัสผ่านไม่สำเร็จ: ${error.message}` }, 400)
    return reply({ data: { id: target!.id } })
  } catch (err) {
    console.error(err)
    return reply({ error: `เกิดข้อผิดพลาดในระบบ: ${(err as Error)?.message ?? err}` }, 500)
  }
})
