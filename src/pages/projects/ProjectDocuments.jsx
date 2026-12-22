import { useMemo, useState } from "react";
import { rowClick } from "../../lib/rowClick";
import { Link, useNavigate } from "react-router-dom";
import { FileText, Search } from "lucide-react";
import StatusBadge from "../../components/common/StatusBadge";
import StatusTabs from "../../components/common/StatusTabs";
import { baht } from "../../lib/projects";
import { formatThaiDate } from "../../lib/accounting";
import { DOC_GROUPS, filterProjectDocs } from "../../lib/projectDocs";

const LIMIT = 8;
const KIND_TONE = {
  sales: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300",
  purchasing: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  accounting: "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300",
  store: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
};

/**
 * เอกสารทุกฝ่ายของโครงการในตารางเดียว กรองตามฝ่ายและค้นหาได้
 * actions: [{ group, label, to }] ลิงก์สร้าง/เปิดหน้าของแต่ละฝ่าย
 */
export default function ProjectDocuments({ docs, actions, storeSummary }) {
  const navigate = useNavigate();
  const [group, setGroup] = useState("");
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const shown = useMemo(() => filterProjectDocs(docs, { group, search }), [docs, group, search]);
  const rows = showAll ? shown : shown.slice(0, LIMIT);
  const tabs = [
    { key: "", label: "ทั้งหมด", count: docs.length },
    ...DOC_GROUPS.map((g) => ({ ...g, count: docs.filter((d) => d.group === g.key).length })),
  ];

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
          <FileText className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          เอกสารของโครงการ
        </h2>
        <StatusTabs items={tabs} value={group} onChange={(key) => { setGroup(key); setShowAll(false); }} />
        <div className="relative ml-auto w-full sm:w-60">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label="ค้นหาเอกสารของโครงการ"
            placeholder="ค้นหาเลขที่ / รายละเอียด..."
            className="h-8 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2 text-sm focus:border-emerald-500 focus:outline-none dark:border-slate-700"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
        {actions.filter((a) => !group || a.group === group).map((a) => (
          <Link
            key={a.to}
            to={a.to}
            className="rounded-md border border-slate-200 px-2 py-0.5 font-semibold text-slate-700 transition hover:border-emerald-400 hover:text-emerald-700 dark:border-slate-700 dark:text-slate-300 dark:hover:text-emerald-400"
          >
            {a.label}
          </Link>
        ))}
        {group === "store" && <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">{storeSummary}</span>}
      </div>

      {rows.length === 0 ? (
        <p className="erp-empty">{docs.length === 0 ? "ยังไม่มีเอกสารที่ผูกกับโครงการนี้" : "ไม่พบเอกสารตามที่เลือก"}</p>
      ) : (
        <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="erp-thead">
              <tr>
                <th className="w-16 px-3 py-1.5">ชนิด</th>
                <th className="w-44 px-3 py-1.5">เลขที่</th>
                <th className="w-24 px-3 py-1.5">วันที่</th>
                <th className="px-3 py-1.5">รายละเอียด</th>
                <th className="w-32 px-3 py-1.5 text-right">ยอด (บาท)</th>
                <th className="w-36 px-3 py-1.5">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((d) => (
                <tr key={d.key} className={`transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${d.cancelled ? "bg-rose-50/50 dark:bg-rose-950/20" : ""}`} {...rowClick(d.to && (() => navigate(d.to)))}>
                  <td className="px-3 py-1.5">
                    <span className={`inline-block rounded border px-1.5 text-xs font-bold ${KIND_TONE[d.group]}`}>{d.kind}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono font-semibold">
                    {d.to ? <Link to={d.to} className="text-sky-700 hover:underline dark:text-sky-400">{d.no || "-"}</Link> : d.no || "-"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-500 dark:text-slate-400">{formatThaiDate(d.date)}</td>
                  <td className="max-w-0 truncate px-3 py-1.5 text-slate-700 dark:text-slate-300" title={d.detail || undefined}>{d.detail || "-"}</td>
                  <td className={`whitespace-nowrap px-3 py-1.5 text-right font-mono font-semibold tabular-nums ${d.cancelled ? "text-slate-400 line-through" : "text-slate-900 dark:text-slate-100"}`}>
                    {d.amount == null ? "-" : baht(d.amount)}
                  </td>
                  <td className="px-3 py-1.5">{d.status ? <StatusBadge status={d.status.tone} label={d.status.label} /> : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {shown.length > LIMIT && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 cursor-pointer text-sm font-semibold text-sky-700 hover:underline dark:text-sky-400">
          {showAll ? "ย่อรายการ" : `ดูทั้งหมด ${shown.length} รายการ`}
        </button>
      )}
    </section>
  );
}
