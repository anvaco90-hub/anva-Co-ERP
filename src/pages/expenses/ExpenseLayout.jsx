import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'

export default function ExpenseLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const location = useLocation()

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached accent="sky" items={moduleTabs('/expenses', location)} />

      <Outlet context={{ dateFilter, setDateFilter }} />
    </div>
  )
}
