import { useEffect, useState, useMemo, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchAll, supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { STATUS_LABELS, baht } from "../../lib/projects";
import { localToday } from "../../lib/dates";
import { formatThaiDate } from "../../lib/accounting";
import { can } from "../../lib/permissions";
import ProjectStatusControl from "./ProjectStatusControl";
import { contractOf } from "../../lib/jobCostSheet";
import { loadProjectTotals } from "../../lib/projectCostData";
import { Briefcase, Edit2, Eye, FileText, Plus, Trash2 } from "lucide-react";
import RowActionMenu from "../../components/common/RowActionMenu";
import { deleteProject, projectActionErrorText } from "../../lib/projectDelete";
import { toast } from "../../lib/toast";
import Button from "../../components/common/Button";
import ListToolbar from "../../components/common/ListToolbar";
import PageHeader from "../../components/common/PageHeader";
import SkeletonTable from "../../components/common/SkeletonTable";
import StatusTabs from "../../components/common/StatusTabs";
import Pagination from "../../components/Pagination";
import LoadError from "../../components/common/LoadError";
import { loadErrorOf } from "../../lib/loadError";
import { rowClick } from "../../lib/rowClick";
import TableSortFilter from "../../components/TableSortFilter";

const PROJECT_SORT_OPTIONS = [
  { value: "code_asc", label: "รหัสโครงการ (น้อยไปมาก)" },
  { value: "code_desc", label: "รหัสโครงการ (มากไปน้อย)" },
  { value: "name_asc", label: "ชื่อโครงการ (ก-ฮ)" },
  { value: "name_desc", label: "ชื่อโครงการ (ฮ-ก)" },
  { value: "amount_desc", label: "มูลค่าสัญญา (มากไปน้อย)" },
  { value: "amount_asc", label: "มูลค่าสัญญา (น้อยไปมาก)" },
  { value: "date_desc", label: "สร้างล่าสุดก่อน" },
  { value: "date_asc", label: "สร้างเก่าสุดก่อน" },
];
const STATUS_TONE = { in_progress: "info", on_hold: "danger", completed: "success", cancelled: "neutral" };

export default function ProjectList() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [projects, setProjects] = useState([]);
  // คำค้นและสถานะอยู่ใน URL: กดเข้าโครงการแล้วย้อนกลับมา ตัวกรองยังอยู่
  const [params, setParams] = useSearchParams();
  const search = params.get("q") || "";
  const status = params.get("status") || "";
  const setParam = (key, value) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  const today = localToday();
  const [sortBy, setSortBy] = useState("code_asc");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // actual cost per project for the profit column; null = not loaded or a source failed
  const [costs, setCosts] = useState(null);
  const [creditNotes, setCreditNotes] = useState(new Map());
  const canSeeOffice = can(profile?.role, "accounting");

  useEffect(() => {
    if (!projects.length || costs) return;
    loadProjectTotals(projects, { canSeeOffice })
      .then(({ totals, credits, warnings }) => {
        if (warnings.length) console.error("project costs:", warnings);
        setCreditNotes(credits);
        setCosts(warnings.length ? new Map() : totals);
      })
      .catch((err) => {
        console.error(err);
        setCosts(new Map());
      });
  }, [projects, costs, canSeeOffice]);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      supabase.from("projects").select("*").order("created_at", { ascending: false }),
      supabase
        .from("quotations")
        .select("id, project_id, quotation_no, status, tax_type, subtotal, after_discount, vat_amount, issue_date, created_at")
        .order("issue_date", { ascending: false }),
      // a failed read only loses the fallback budget, not the list
      fetchAll(() => supabase.from("project_budget_items").select("id, project_id, budgeted_amount")).catch(() => ({ data: [] })),
    ])
      .then(([pRes, qRes, bRes]) => {
        // ใบเสนอราคาโหลดไม่ได้ = มูลค่าสัญญาผิด จึงแจ้งเตือนด้วย ไม่ปล่อยเงียบ
        setError(loadErrorOf(pRes, qRes));
        const itemBudget = {};
        (bRes.data || []).forEach((b) => { itemBudget[b.project_id] = (itemBudget[b.project_id] || 0) + Number(b.budgeted_amount || 0); });
        if (pRes.error) {
          console.error(pRes.error);
          setProjects([]);
          return;
        }
        const rawProjects = pRes.data || [];
        const quotes = qRes.error ? [] : qRes.data || [];

        const quotesByPrj = {};
        quotes.forEach((qt) => {
          if (!qt.project_id) return;
          if (!quotesByPrj[qt.project_id]) quotesByPrj[qt.project_id] = [];
          quotesByPrj[qt.project_id].push(qt);
        });

        const enriched = rawProjects.map((p) => {
          const contract = contractOf(p, quotesByPrj[p.id] || []);
          return {
            ...p,
            // same rule as the project page: the typed budget, else the sum of the budget items
            budget_total: Number(p.budget_total) > 0 ? p.budget_total : Math.round((itemBudget[p.id] || 0) * 100) / 100,
            contract_pre_vat: contract.subtotal,
          };
        });

        setProjects(enriched);
      })
      .catch((err) => {
        console.error(err);
        setError(err?.message || "โหลดข้อมูลโครงการไม่สำเร็จ");
        setProjects([]);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleDelete = async (p) => {
    try {
      const { deleted, cancelledAt } = await deleteProject(p);
      if (deleted) setProjects((prev) => prev.filter((x) => x.id !== p.id));
      if (cancelledAt) setProjects((prev) => prev.map((x) => (x.id === p.id ? { ...x, status: "cancelled", updated_at: cancelledAt } : x)));
    } catch (err) {
      toast(projectActionErrorText(err), "error");
    }
  };

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const filtered = projects.filter(
      (p) =>
        (!status || p.status === status) &&
        (!q || [p.project_code, p.project_name, p.client_name, p.customer_name].some((v) =>
          (v ?? "").toLowerCase().includes(q)
        ))
    );

    return filtered.sort((a, b) => {
      if (sortBy === "name_asc") return (a.project_name || "").localeCompare(b.project_name || "", "th");
      if (sortBy === "name_desc") return (b.project_name || "").localeCompare(a.project_name || "", "th");
      if (sortBy === "code_asc") return (a.project_code || "").localeCompare(b.project_code || "", undefined, { numeric: true });
      if (sortBy === "code_desc") return (b.project_code || "").localeCompare(a.project_code || "", undefined, { numeric: true });
      if (sortBy === "amount_desc") return Number(b.contract_pre_vat || b.budget_total || 0) - Number(a.contract_pre_vat || a.budget_total || 0);
      if (sortBy === "amount_asc") return Number(a.contract_pre_vat || a.budget_total || 0) - Number(b.contract_pre_vat || b.budget_total || 0);
      if (sortBy === "date_asc") return (a.created_at || a.start_date || "").localeCompare(b.created_at || b.start_date || "");
      // Default: date_desc
      return (b.created_at || b.start_date || "").localeCompare(a.created_at || a.start_date || "");
    });
  }, [projects, q, status, sortBy]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, status]);

  const paginatedProjects = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return shown.slice(start, start + pageSize);
  }, [shown, currentPage, pageSize]);

  const shownContract = shown.reduce((sum, p) => sum + Number(p.contract_pre_vat || 0), 0);
  const tabs = [
    { key: "", label: "ทั้งหมด", count: projects.length },
    ...Object.entries(STATUS_LABELS).map(([key, label]) => ({ key, label, count: projects.filter((p) => p.status === key).length, tone: STATUS_TONE[key] })),
  ];
  const summary = shown.length > 0 && (
    <>{shown.length} โครงการ · สัญญารวม <b>{baht(shownContract)}</b> บาท (ก่อน VAT)</>
  );

  return (
    <div className="space-y-3 pb-10">
      <PageHeader
        icon={Briefcase}
        title="โครงการและงบประมาณ"
        subtitle="มูลค่าสัญญา งบควบคุม และกำไรคาดการณ์ของแต่ละโครงการ"
        actions={can(profile.role, "projects") && (
          <Button as={Link} to="/projects/new" size="sm" icon={<Plus className="h-4 w-4" />}>สร้างโครงการ</Button>
        )}
      />

      <StatusTabs items={tabs} value={status} onChange={(key) => setParam("status", key)} summary={summary} />

      <ListToolbar
        search={search}
        onSearchChange={(value) => setParam("q", value)}
        searchPlaceholder="ค้นหารหัส / ชื่อโครงการ / ลูกค้า (กด / เพื่อค้นหา)"
        customFilters={<TableSortFilter value={sortBy} onChange={setSortBy} options={PROJECT_SORT_OPTIONS} />}
      />

      <LoadError error={error} onRetry={load} loading={loading} />

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <SkeletonTable rows={6} cols={7} />
        ) : shown.length === 0 ? (
          <p className="erp-empty">{error ? "ไม่มีข้อมูลแสดง" : projects.length === 0 ? "ยังไม่มีโครงการ" : "ไม่พบโครงการที่ค้นหา"}</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-left text-sm">
                <thead className="erp-thead">
                  <tr>
                    <th className="px-3 py-2">โครงการ</th>
                    <th className="w-48 px-3 py-2">ลูกค้า</th>
                    <th className="w-48 px-3 py-2">ระยะเวลา</th>
                    <th className="w-36 px-3 py-2 text-right">สัญญา (ก่อน VAT)</th>
                    <th className="w-32 px-3 py-2 text-right">งบควบคุม</th>
                    <th className="w-36 px-3 py-2 text-right" title="สัญญาก่อน VAT ลบใบลดหนี้ และลบค่าที่มากกว่าระหว่างงบกับต้นทุนจริง">กำไรคาดการณ์</th>
                    <th className="w-44 px-3 py-2">สถานะ</th>
                    <th className="w-28 px-3 py-2 text-center">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedProjects.map((p) => {
                    const budgetAmt = Number(p.budget_total || 0);
                    const preVat = Number(p.contract_pre_vat || 0);
                    const contractAmt = preVat;
                    const cost = costs?.get(p.id);
                    // same rule as the project page: contract - credit notes - max(budget, actual cost)
                    const grossMargin = preVat - (creditNotes.get(p.id) || 0) - Math.max(budgetAmt, cost ?? 0);
                    const overdue = p.end_date && p.end_date < today && !["completed", "cancelled"].includes(p.status);
                    return (
                      <tr
                        key={p.id}
                        {...rowClick(() => navigate(`/projects/${p.id}`))}
                        className="cursor-pointer transition hover:bg-slate-50 dark:hover:bg-slate-800/60"
                      >
                        <td className="max-w-0 px-3 py-1.5">
                          <Link to={`/projects/${p.id}`} title={p.project_name} className="block truncate font-bold text-slate-900 hover:text-sky-700 hover:underline dark:text-slate-100 dark:hover:text-sky-400">{p.project_name}</Link>
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{p.project_code}</span>
                        </td>
                        <td className="max-w-0 truncate px-3 py-1.5 text-slate-700 dark:text-slate-300" title={p.client_name || p.customer_name}>{p.client_name || p.customer_name || "-"}</td>
                        <td className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400">
                          {p.start_date || p.end_date ? `${formatThaiDate(p.start_date)} – ${formatThaiDate(p.end_date)}` : "-"}
                          {overdue && <div className="font-semibold text-rose-600 dark:text-rose-400">เลยกำหนด</div>}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">
                          {contractAmt > 0 ? baht(contractAmt) : "-"}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums text-indigo-700 dark:text-indigo-400">{baht(budgetAmt)}</td>
                        <td className={`px-3 py-1.5 text-right font-mono font-semibold tabular-nums ${preVat <= 0 || cost === undefined || grossMargin >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                          {preVat > 0 && cost !== undefined ? (
                            <>{baht(grossMargin)}<div className="text-xs font-normal">{((grossMargin / preVat) * 100).toFixed(1)}%</div></>
                          ) : <span className="font-sans text-xs font-normal text-slate-400">{preVat <= 0 ? "รอสัญญา" : costs ? "โหลดต้นทุนไม่ได้" : "กำลังคิด..."}</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <ProjectStatusControl
                            project={p}
                            canEdit={can(profile.role, "projects")}
                            onChanged={(next, updated_at) =>
                              setProjects((prev) => prev.map((x) => (x.id === p.id ? { ...x, status: next, updated_at } : x)))
                            }
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <div className="flex items-center justify-center gap-1">
                            <Link to={`/projects/${p.id}`} title="ดูรายละเอียด" aria-label={`ดูรายละเอียด ${p.project_name}`} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-700">
                              <Eye className="h-4 w-4" />
                            </Link>
                            <RowActionMenu
                              actions={[
                                { label: "แก้ไขโครงการ", icon: Edit2, hidden: !can(profile.role, "projects"), onClick: () => navigate(`/projects/${p.id}/edit`) },
                                { label: "รายงานสรุป", icon: FileText, onClick: () => navigate(`/accounting/job-cost-sheet?project=${p.id}`) },
                                { label: "ลบโครงการ", icon: Trash2, danger: true, divider: true, hidden: !can(profile.role, "projects"), onClick: () => handleDelete(p) },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="border-t border-slate-200 px-3 py-2 dark:border-slate-800">
              <Pagination
                currentPage={currentPage}
                totalItems={shown.length}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={(newSize) => {
                  setPageSize(newSize);
                  setCurrentPage(1);
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
