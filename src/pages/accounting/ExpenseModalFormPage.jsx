import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { fetchUnifiedVendors } from '../../lib/contactsSync'
import ExpenseFormModal from './ExpenseFormModal'

const LIST = '/accounting/expenses'

/** The classic expense form (ExpenseFormModal) shown as a full page. /form = create, /form/:id = edit an old-style doc. */
export default function ExpenseModalFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [projects, setProjects] = useState([])
  const [vendors, setVendors] = useState([])
  const [expense, setExpense] = useState(null)
  const [ready, setReady] = useState(!id)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [proj, ven, exp] = await Promise.all([
          supabase.from('projects').select('id, project_code, project_name').order('project_code'),
          fetchUnifiedVendors().catch(() => []),
          id ? supabase.from('expenses').select('*').eq('id', id).maybeSingle() : null,
        ])
        if (!alive) return
        if (exp?.error || (id && !exp?.data)) throw new Error(exp?.error?.message || 'ไม่พบใบค่าใช้จ่าย')
        // RPC docs must be edited through update_expense (full form page), never by this direct-update form
        if (exp?.data && exp.data.is_legacy === false) return navigate(`${LIST}/${id}?edit=1`, { replace: true })
        setProjects(proj.data || [])
        setVendors(ven || [])
        setExpense(exp?.data || null)
        setReady(true)
      } catch (err) {
        if (alive) setError(err.message)
      }
    })()
    return () => { alive = false }
  }, [id, navigate])

  if (error) return <p role="alert" className="p-6 text-sm text-rose-600">{error}</p>
  if (!ready) return <p className="p-6 text-sm text-slate-500">กำลังโหลด...</p>
  return (
    <ExpenseFormModal
      isOpen
      asPage
      initialInternalMode={params.get('kind') === 'internal'}
      initialExpense={expense}
      onClose={() => navigate(LIST)}
      projects={projects}
      vendors={vendors}
    />
  )
}
