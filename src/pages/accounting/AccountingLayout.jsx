import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import ModuleTabsBar from '../../components/common/ModuleTabsBar'
import { moduleTabs } from '../../components/common/moduleTabs'
import { useAuth } from '../../context/AuthContext'
import { createDefaultAccountingDateFilter } from '../../lib/accountingDateFilter'
import { getNavSection } from '../../lib/navigation'

// Several sidebar modules share the /accounting URLs (expenses, reports, site work): show the tabs of the one that owns the page.
export default function AccountingLayout() {
  const [dateFilter, setDateFilter] = useState(createDefaultAccountingDateFilter)

  const location = useLocation()
  const { profile } = useAuth()
  const section = getNavSection(location.pathname, location.search)?.path || '/accounting'

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      <ModuleTabsBar attached items={moduleTabs(section, location, profile?.role)} />

      {/* Main Page Content */}
      <div>
        <Outlet context={{ dateFilter, setDateFilter }} />
      </div>
    </div>
  )
}
