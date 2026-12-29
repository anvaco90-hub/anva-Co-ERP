import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'
import { useAuth } from '../../context/AuthContext'

export default function SalesLayout() {
  const location = useLocation()
  const { profile } = useAuth()

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached items={moduleTabs('/quotations', location, profile?.role)} />

      <Outlet />
    </div>
  )
}
