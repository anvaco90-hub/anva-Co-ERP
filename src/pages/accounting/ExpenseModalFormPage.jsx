import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import { useAuth } from '../../context/AuthContext'
import { requireExpenseWithoutPo } from '../../lib/permissions'
import ExpenseFormModal from './ExpenseFormModal'

const LIST = '/accounting/expenses'

/** The classic expense form (ExpenseFormModal) shown as a full page, for new documents. Editing is on the document page. */
export default function ExpenseModalFormPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [projects, setProjects] = useState([])
  const [vendors, setVendors] = useState([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const { profile } = useAuth()
  const checked = useRef(false) // StrictMode runs effects twice

  // checked here, not on the button: Alt+N, ?action=create and a typed URL open this form too
  useEffect(() => {
    if (checked.current) return
    checked.current = true
    if (!requireExpenseWithoutPo(profile?.role)) navigate(LIST, { replace: true })
  }, [profile?.role, navigate])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [proj, ven] = await Promise.all([
          supabase.from('projects').select('id, project_code, project_name').order('project_code'),
          fetchUnifiedVendors().catch(() => []),
        ])
        if (!alive) return
        setProjects(proj.data || [])
        setVendors(ven || [])
        setReady(true)
      } catch (err) {
        if (alive) setError(err.message)
      }
    })()
    return () => { alive = false }
  }, [])

  if (error) return <p role="alert" className="p-6 text-sm text-rose-600">{error}</p>
  if (!ready) return <p className="p-6 text-sm text-slate-500">กำลังโหลด...</p>
  return (
    <ExpenseFormModal
      isOpen
      asPage
      initialInternalMode={params.get('kind') === 'internal'}
      onClose={() => navigate(LIST)}
      projects={projects}
      vendors={vendors}
    />
  )
}
