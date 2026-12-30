import { useEffect, useRef } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { can, DENIED_MESSAGE } from '../lib/permissions'
import { toast } from '../lib/toast'
import Button from './common/Button'

function Denied({ to }) {
  const shown = useRef(false) // StrictMode runs effects twice
  useEffect(() => {
    if (shown.current) return
    shown.current = true
    toast(DENIED_MESSAGE, 'error')
  }, [])
  return <Navigate to={to} replace />
}

export default function ProtectedRoute({ roles, write, fallback = '/', children }) {
  const { session, profile, loading, signOut } = useAuth()

  if (loading) return <div className="p-8 text-slate-500 dark:text-slate-400">กำลังโหลด...</div>
  if (!session) return <Navigate to="/login" replace />

  if (!profile || !profile.is_active) {
    return (
      <div className="mx-auto mt-20 max-w-md rounded-lg bg-white p-6 text-center dark:bg-slate-900">
        <p className="font-semibold">บัญชียังไม่ได้เปิดใช้งาน</p>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">กรุณาติดต่อผู้ดูแลระบบเพื่อกำหนดสิทธิ์การใช้งาน</p>
        {/* sign out, not a link: with a live session /login sends the user straight back here */}
        <Button className="mt-4" onClick={signOut}>กลับไปหน้าเข้าสู่ระบบ</Button>
      </div>
    )
  }
  if (roles && !roles.includes(profile.role)) return <Navigate to="/" replace />
  if (write && !can(profile.role, write)) return <Denied to={fallback} />
  return children
}