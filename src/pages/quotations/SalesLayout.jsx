import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'

export default function SalesLayout() {
  const location = useLocation()

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached accent="sky" items={moduleTabs('/quotations', location)} />

      <Outlet />
    </div>
  )
}
