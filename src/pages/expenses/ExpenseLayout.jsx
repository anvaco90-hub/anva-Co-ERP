import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'
import { useAuth } from '../../context/AuthContext'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'

export default function ExpenseLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)
  const location = useLocation()
  const { profile } = useAuth()

  return (
    <div className="space-y-3 pb-10 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached items={moduleTabs('/expenses', location, profile?.role)} />

      <Outlet context={{ dateFilter, setDateFilter }} />
    </div>
  )
}
