import { confirmDanger } from '../../lib/confirmDialog'
import { useCallback, useEffect, useState, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { BUDGET_CATEGORIES, baht } from "../../lib/projects";
import { can } from "../../lib/permissions";
import { buildJobCostSheet } from "../../lib/jobCostSheet";
import { loadProjectCost } from "../../lib/projectCostData";
import {
  isCancelledStatus,
  normalizeBudgetCategory,
} from "../../lib/projectFinancials";
import ProjectStatusControl from "./ProjectStatusControl";
import { isStockIssuePosted } from "../../lib/quotationStockCheck";
import { FieldError, fieldErrorClass } from "../../components/FieldError";
import {
  SIMULATED_PROJECTS,
  PROJECT_DETAILED_BUDGETS,
  SIMULATED_PURCHASE_ORDERS,
  SIMULATED_EXPENSES,
} from "../../lib/dashboardSimulationData";
import {
  DollarSign,
  Layers,
  FileText,
  ShoppingCart,
  Receipt,
  Package,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  TrendingUp,
  MapPin,
  Download,
  Warehouse,
  RotateCcw,
} from "lucide-react";

function getNumberUnitLabel(num) {
  const n = Number(num);
  if (isNaN(n) || n === 0) return "";
  if (n >= 1000000)
    return `(${(n / 1000000).toLocaleString("th-TH", { maximumFractionDigits: 2 })} ล้านบาท)`;
  if (n >= 100000)
    return `(${(n / 100000).toLocaleString("th-TH", { maximumFractionDigits: 2 })} แสนบาท)`;
  if (n >= 10000)
    return `(${(n / 10000).toLocaleString("th-TH", { maximumFractionDigits: 2 })} หมื่นบาท)`;
  if (n >= 1000)
    return `(${(n / 1000).toLocaleString("th-TH", { maximumFractionDigits: 2 })} พันบาท)`;
  return "";
}

function calcDurationDays(startDate, endDate) {
  if (!startDate || !endDate) return null;
  const s = new Date(startDate);
  const e = new Date(endDate);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return null;
  const diff = Math.round((e - s) / (1000 * 60 * 60 * 24));
  return diff >= 0 ? diff + 1 : null;
}

async function safeListQuery(promise, label) {
  try {
    const res = await promise;
    if (res?.error) {
      console.warn(`ProjectDetail [${label}] warning:`, res.error.message || res.error);
      return [];
    }
    return res?.data || [];
  } catch (err) {
    console.warn(`ProjectDetail [${label}] query failed:`, err);
    return [];
  }
}

export default function ProjectDetail() {
  const { id } = useParams();
  const { profile } = useAuth();
  const canEdit = can(profile.role, "projects");
  const canIssue = can(profile.role, "stock_issue");
  const canReturnStock = can(profile.role, "stock_master");

  const [project, setProject] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [items, setItems] = useState([]);
  const [purchaseRequisitions, setPurchaseRequisitions] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [quotations, setQuotations] = useState([]);
  const [boqs, setBoqs] = useState([]);
  const [stockIssues, setStockIssues] = useState([]);
  const [stockAdjustments, setStockAdjustments] = useState([]);
  const [salesInvoices, setSalesInvoices] = useState([]);
  const [isSimulation, setIsSimulation] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [loading, setLoading] = useState(true);
  const [costInput, setCostInput] = useState({});
  const [costWarnings, setCostWarnings] = useState([]);
  const [importingBoq, setImportingBoq] = useState(false);

  // View Mode: 'categories' (สรุปรายหมวด) | 'itemized' (แจกแจงรายการอุปกรณ์ย่อย)
  const [viewMode, setViewMode] = useState("categories");
  const [itemFilter, setItemFilter] = useState(null); // category shown in the item table; null = all

  // New Item Form State
  const [showAddForm, setShowAddForm] = useState(false);
  const [category, setCategory] = useState(BUDGET_CATEGORIES[0]);
  const [itemName, setItemName] = useState("");
  const [itemCode, setItemCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("รายการ");
  const [unitCost, setUnitCost] = useState("");
  const [itemFormErrors, setItemFormErrors] = useState({});

  // Editing state
  const [editingId, setEditingId] = useState(null);
  const [editItem, setEditItem] = useState(null);

  // Document list limit (จำนวนรายการที่แสดงในกล่องเชื่อมโยงเอกสาร 4 แผนก)
  const [docLimit, setDocLimit] = useState(5); // 3 | 5 | 10 | 0 (0 = แสดงทั้งหมด)

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setActionError("");
    try {
      const pRes = await supabase.from("projects").select("*").eq("id", id).maybeSingle();

      if (pRes.data) {
        setProject(pRes.data);
        setIsSimulation(false);

        const [
          dbItems,
          dbPRs,
          dbPOs,
          dbExps,
          dbQuotes,
          dbBoqs,
          dbIssues,
          dbReturns,
          dbInvoices,
          cost,
        ] = await Promise.all([
          safeListQuery(
            supabase.from("project_budget_items").select("*").eq("project_id", id).order("category"),
            "project_budget_items"
          ),
          safeListQuery(
            supabase.from("purchase_requisitions").select("*").eq("project_id", id).order("request_date", { ascending: false }),
            "purchase_requisitions"
          ),
          safeListQuery(
            supabase.from("purchase_orders").select("*, purchase_order_items(po_id, item_id)").eq("project_id", id).order("order_date", { ascending: false }),
            "purchase_orders"
          ),
          safeListQuery(
            supabase.from("expenses").select("*").eq("project_id", id).order("expense_date", { ascending: false }),
            "expenses"
          ),
          safeListQuery(
            supabase.from("quotations").select("*").eq("project_id", id).order("issue_date", { ascending: false }),
            "quotations"
          ),
          safeListQuery(
            supabase.from("boqs").select("*").eq("project_id", id).order("created_at", { ascending: false }),
            "boqs"
          ),
          safeListQuery(
            supabase
              .from("stock_issues")
              .select("id, issue_no, issue_date, notes, created_at, approval_status, stock_issue_items(quantity, unit_cost, inventory_items(id, item_code, item_name, unit, avg_unit_cost))")
              .eq("project_id", id)
              .order("created_at", { ascending: false })
              .then(async (res) => {
                if (res.error) {
                  return supabase.from("stock_issues").select("*").eq("project_id", id);
                }
                return res;
              }),
            "stock_issues"
          ),
          safeListQuery(
            supabase
              .from("stock_adjustments")
              .select("id, adj_no, qty_before, qty_after, unit_cost, reason, created_at, source_project_id, inventory_items(id, item_code, item_name, unit, avg_unit_cost)")
              .eq("source_project_id", id)
              .order("created_at", { ascending: false })
              .then(async (res) => {
                if (res.error) {
                  return supabase.from("stock_adjustments").select("*").eq("source_project_id", id);
                }
                return res;
              }),
            "stock_adjustments"
          ),
          safeListQuery(
            supabase
              .from("sales_invoices")
              .select("id, invoice_no, issue_date, due_date, total_amount, paid_amount, remaining_amount, status, is_opening_balance")
              .eq("project_id", id)
              .order("issue_date", { ascending: false }),
            "sales_invoices"
          ),
          loadProjectCost(id),
        ]);
        setCostInput(cost.input);
        setCostWarnings(cost.warnings);

        setItems(dbItems);
        setPurchaseRequisitions(dbPRs);
        setPurchaseOrders(dbPOs);
        setExpenses(dbExps);
        setQuotations(dbQuotes);
        setBoqs(dbBoqs);
        setStockIssues(dbIssues);
        setStockAdjustments(dbReturns);
        setSalesInvoices(dbInvoices);
        return;
      }

      // Only allow simulation mode if explicitly navigating to a demo ID (prj-...)
      const simMatch = SIMULATED_PROJECTS.find((p) => p.id === id);
      if (simMatch) {
        setProject({
          ...simMatch,
          client_name: simMatch.client_name || simMatch.customer_name,
          budget_total: simMatch.budget_total || simMatch.contract_amount * 0.8,
        });
        setItems(PROJECT_DETAILED_BUDGETS[id] || []);
        const simPOs = SIMULATED_PURCHASE_ORDERS.filter(
          (po) => po.project_code === simMatch.project_code || po.project_name?.includes("Solar")
        );
        setPurchaseOrders(simPOs);
        setExpenses(SIMULATED_EXPENSES.slice(0, 3));
        setCostInput({
          project: simMatch,
          pos: simPOs,
          expenses: SIMULATED_EXPENSES.slice(0, 3),
        });
        setCostWarnings([]);
        setPurchaseRequisitions([]);
        setQuotations([]);
        setBoqs([]);
        setStockIssues([]);
        setStockAdjustments([]);
        setSalesInvoices([]);
        setIsSimulation(true);
      } else {
        setProject(null);
        setNotFound(true);
      }
    } catch (err) {
      console.error("Failed loading project detail:", err);
      setProject(null);
      setActionError("ไม่สามารถโหลดข้อมูลโครงการได้");
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const sheet = useMemo(
    () => buildJobCostSheet({ ...costInput, budgetItems: items }),
    [costInput, items]
  );

  const contractAmount = sheet.contract.subtotal;
  const contractSourceLabel = sheet.contract.source ? `อ้างอิง: ${sheet.contract.source}` : "ยังไม่ได้ระบุสัญญาหรือใบเสนอราคา";
  const totalBudget = sheet.budget;
  const budgetFromItemsOnly = !(Number(project?.budget_total) > 0) && sheet.budget > 0;
  const allocatedBudget = items.reduce((s, i) => s + Number(i.budgeted_amount || 0), 0);
  const poTotalSpent = sheet.sources.po;
  const expTotalSpent = sheet.sources.expense;
  const siteTotalSpent = sheet.sources.fleet + sheet.sources.labor + sheet.sources.retention;
  const { netStoreCost, netStoreDelta, issuedTotal: storeIssuedTotal, returnedTotal: storeReturnedTotal } = sheet.store;
  const totalActualSpent = sheet.directCost;
  const remainingBudget = sheet.remaining;
  const budgetUsagePct = sheet.usagePct.toFixed(1);
  const projectedGrossMargin = contractAmount > 0 ? contractAmount - totalBudget : 0;
  const projectedGrossMarginPct = contractAmount > 0 ? ((projectedGrossMargin / contractAmount) * 100).toFixed(1) : "0.0";
  const billedTotal = sheet.billed.total;
  const collectedTotal = sheet.received.total;
  const activePOs = purchaseOrders.filter((r) => !isCancelledStatus(r.status));
  const activeExpenses = expenses.filter((r) => !isCancelledStatus(r.status));
  const activeInvoices = salesInvoices.filter((r) => !isCancelledStatus(r.status));
  const categorySummary = sheet.categories.map((c) => ({ ...c, actualSpent: c.actual }));
  const shownItems = itemFilter ? items.filter((i) => normalizeBudgetCategory(i.category) === itemFilter) : items;

  const durationDays = calcDurationDays(project?.start_date, project?.end_date);

  const insertBudgetItemToDb = async (payload) => {
    const fullInsert = await supabase
      .from("project_budget_items")
      .insert(payload)
      .select()
      .single();

    if (!fullInsert.error) return fullInsert.data;

    // Fallback if older schema only has core columns (project_id, category, budgeted_amount)
    if (/column/i.test(fullInsert.error.message || "")) {
      const minimalInsert = await supabase
        .from("project_budget_items")
        .insert({
          project_id: payload.project_id,
          category: payload.category,
          budgeted_amount: payload.budgeted_amount,
        })
        .select()
        .single();
      if (!minimalInsert.error) {
        return { ...payload, ...minimalInsert.data };
      }
      throw minimalInsert.error;
    }

    throw fullInsert.error;
  };

  // Handle adding new budget item
  const handleAddItem = async () => {
    setActionError("");
    setActionSuccess("");
    const newErrors = {};
    if (!itemName.trim()) {
      newErrors.itemName = "ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุชื่ออุปกรณ์/บริการ)";
    }
    if (!unitCost || Number(unitCost) <= 0) {
      newErrors.unitCost = "ช่องนี้ยังไม่กรอก ช่องว่างนะ (ระบุราคาต่อหน่วย)";
    }
    if (quantity === "" || Number(quantity) <= 0) {
      newErrors.quantity = "ช่องนี้ยังไม่กรอก ช่องว่างนะ (จำนวนต้องมากกว่า 0)";
    }

    if (Object.keys(newErrors).length > 0) {
      setItemFormErrors(newErrors);
      return;
    }

    const qty = Number(quantity) || 1;
    const cost = Number(unitCost) || 0;
    const totalAmt = Math.round(qty * cost * 100) / 100;

    const payload = {
      project_id: id,
      category,
      item_name: itemName.trim(),
      item_code: itemCode.trim() || "-",
      quantity: qty,
      unit: unit.trim() || "รายการ",
      unit_cost: cost,
      budgeted_amount: totalAmt,
      actual_spent: 0,
      po_ref: "-",
    };

    try {
      let createdItem = { id: `bi-sim-${Date.now()}`, ...payload };
      if (!isSimulation) {
        createdItem = await insertBudgetItemToDb(payload);
      }

      setItems((prev) => [...prev, createdItem]);
      setItemName("");
      setItemCode("");
      setQuantity("1");
      setUnit("รายการ");
      setUnitCost("");
      setItemFormErrors({});
      setShowAddForm(false);
      setActionSuccess("บันทึกรายการงบประมาณเรียบร้อยแล้ว");
    } catch (err) {
      console.error("Add budget item error:", err);
      setActionError(`บันทึกรายการไม่สำเร็จ: ${err.message || "เกิดข้อผิดพลาด"}`);
    }
  };

  const activeBoq = boqs.find((b) => !isCancelledStatus(b.status));

  // Handle importing budget items directly from latest active BOQ
  const handleImportFromBoq = async () => {
    const targetBoq = activeBoq;
    if (isSimulation || !targetBoq) return;

    setImportingBoq(true);
    setActionError("");
    setActionSuccess("");
    try {
      const { data: boqItems, error: bErr } = await supabase
        .from("boq_items")
        .select("*")
        .eq("boq_id", targetBoq.id)
        .order("sort_order", { ascending: true });

      if (bErr) throw bErr;
      if (!boqItems || boqItems.length === 0) {
        setActionError(`ไม่พบรายการย่อยใน ${targetBoq.boq_no}`);
        return;
      }

      const toInsert = [];
      for (const bi of boqItems) {
        const qty = Number(bi.quantity || 1);
        const matCost = Number(bi.total_material_cost || 0);
        const labCost = Number(bi.total_labor_cost || 0);
        const totCost = Number(bi.total_amount || 0);

        if (matCost > 0) {
          toInsert.push({
            project_id: id,
            category: BUDGET_CATEGORIES[0],
            item_code: bi.item_code || "-",
            item_name: bi.item_name,
            quantity: qty,
            unit: bi.unit || "ชุด",
            unit_cost: Number(bi.material_unit_cost || matCost / Math.max(qty, 1)),
            budgeted_amount: matCost,
            actual_spent: 0,
            po_ref: targetBoq.boq_no || "-",
          });
        }
        if (labCost > 0) {
          toInsert.push({
            project_id: id,
            category: BUDGET_CATEGORIES[1],
            item_code: bi.item_code || "-",
            item_name: `ค่าแรงติดตั้ง: ${bi.item_name}`,
            quantity: qty,
            unit: bi.unit || "ชุด",
            unit_cost: Number(bi.labor_unit_cost || labCost / Math.max(qty, 1)),
            budgeted_amount: labCost,
            actual_spent: 0,
            po_ref: targetBoq.boq_no || "-",
          });
        }
        if (matCost === 0 && labCost === 0 && totCost > 0) {
          toInsert.push({
            project_id: id,
            category: normalizeBudgetCategory(bi.category),
            item_code: bi.item_code || "-",
            item_name: bi.item_name,
            quantity: qty,
            unit: bi.unit || "รายการ",
            unit_cost: Math.round((totCost / Math.max(qty, 1)) * 100) / 100,
            budgeted_amount: totCost,
            actual_spent: 0,
            po_ref: targetBoq.boq_no || "-",
          });
        }
      }

      if (toInsert.length === 0) {
        setActionError(`รายการใน ${targetBoq.boq_no} ยังไม่มีมูลค่าต้นทุน`);
        return;
      }

      const inserted = [];
      for (const row of toInsert) {
        inserted.push(await insertBudgetItemToDb(row));
      }

      setItems((prev) => [...prev, ...inserted]);
      setActionSuccess(`นำเข้า ${inserted.length} รายการงบประมาณจาก ${targetBoq.boq_no} เรียบร้อยแล้ว`);
      setViewMode("itemized");
    } catch (err) {
      console.error("Import BOQ budget error:", err);
      setActionError(`ดึงรายการจาก BOQ ไม่สำเร็จ: ${err.message || "เกิดข้อผิดพลาด"}`);
    } finally {
      setImportingBoq(false);
    }
  };

  // Handle editing item
  const handleStartEdit = (item) => {
    setEditingId(item.id);
    setEditItem({ ...item });
  };

  const handleSaveEdit = async (itemId) => {
    if (!editItem) return;
    setActionError("");
    const qty = Number(editItem.quantity) || 1;
    const cost = Number(editItem.unit_cost) || 0;
    const totalAmt = Math.round(qty * cost * 100) / 100;
    const updatedFields = {
      category: editItem.category,
      item_code: editItem.item_code || "-",
      item_name: (editItem.item_name || "").trim() || editItem.category,
      quantity: qty,
      unit: (editItem.unit || "").trim() || "รายการ",
      unit_cost: cost,
      budgeted_amount: totalAmt,
      updated_at: new Date().toISOString(),
    };

    try {
      if (!isSimulation) {
        const { error: updErr } = await supabase
          .from("project_budget_items")
          .update(updatedFields)
          .eq("id", itemId);
        if (updErr) {
          if (/column/i.test(updErr.message || "")) {
            const { error: fbErr } = await supabase
              .from("project_budget_items")
              .update({ category: updatedFields.category, budgeted_amount: totalAmt })
              .eq("id", itemId);
            if (fbErr) throw fbErr;
          } else {
            throw updErr;
          }
        }
      }

      setItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, ...updatedFields } : i))
      );
      setEditingId(null);
      setEditItem(null);
      setActionSuccess("แก้ไขรายการงบประมาณเรียบร้อยแล้ว");
    } catch (err) {
      console.error("Update budget item error:", err);
      setActionError(`แก้ไขรายการไม่สำเร็จ: ${err.message || "เกิดข้อผิดพลาด"}`);
    }
  };

  // Handle removing item
  const handleRemoveItem = async (itemId) => {
    if (!await confirmDanger("ยืนยันการลบรายการอุปกรณ์/งบประมาณนี้?")) return;
    setActionError("");
    try {
      if (!isSimulation) {
        const { error: delErr } = await supabase
          .from("project_budget_items")
          .delete()
          .eq("id", itemId);
        if (delErr) throw delErr;
      }
      setItems((prev) => prev.filter((i) => i.id !== itemId));
    } catch (err) {
      console.error("Delete budget item error:", err);
      setActionError(`ลบรายการไม่สำเร็จ: ${err.message || "เกิดข้อผิดพลาด"}`);
    }
  };

  if (loading && !project) {
    return <div className="p-8 text-center text-slate-400 dark:text-slate-500">กำลังโหลดข้อมูลโครงการและหมวดงบประมาณ...</div>;
  }

  if (notFound || !project) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs space-y-4 dark:bg-slate-900 dark:border-slate-700">
        <AlertCircle className="h-10 w-10 text-amber-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">ไม่พบข้อมูลโครงการนี้ในระบบ</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {actionError || "โครงการอาจถูกลบไปแล้ว หรือรหัสโครงการในลิงก์ไม่ถูกต้อง"}
        </p>
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--primary-hover)]"
        >
          ← กลับหน้ารายการโครงการ
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-14 font-sans text-slate-900 leading-normal dark:text-slate-100">
      {/* 1. Header Banner & Status */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Link to="/projects" className="text-sm font-bold text-amber-700 dark:text-amber-400 hover:underline">
                ← กลับหน้ารายการโครงการ
              </Link>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-300">
                {project.project_code}
              </span>
              {isSimulation && (
                <span className="rounded-md bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 px-2 py-0.5 text-xs font-black uppercase">
                  Demo Simulation
                </span>
              )}
            </div>
            <h1 className="mt-2 text-2xl font-black text-slate-900 dark:text-white sm:text-3xl tracking-tight">
              {project.project_name}
            </h1>
            <p className="mt-1 text-sm sm:text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
              <span>ลูกค้า: <strong className="text-slate-800 dark:text-slate-200">{project.client_name || project.customer_name || "-"}</strong></span>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span className="flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                {project.site_address || "ไม่ได้ระบุที่อยู่หน้างาน"}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 self-start sm:self-center">
            <ProjectStatusControl
              project={project}
              canEdit={canEdit && !isSimulation}
              onChanged={(status, updated_at) => setProject((p) => ({ ...p, status, updated_at }))}
            />
            {!isSimulation && (
              <Link
                to={`/accounting/job-cost-sheet?project=${id}`}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-2xs transition"
              >
                รายงานสรุป
              </Link>
            )}
            {canEdit && !isSimulation && (
              <Link
                to={`/projects/${id}/edit`}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-2xs transition"
              >
                แก้ไขโครงการ
              </Link>
            )}
          </div>
        </div>

        {/* Project Contract & Margin Summary */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">
          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-3 border border-slate-200/80 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400 font-semibold">มูลค่าสัญญารวม (Contract)</div>
            <div className="text-base font-black font-mono text-slate-900 dark:text-white mt-0.5 tabular-nums">
              {contractAmount > 0 ? `${baht(sheet.contract.total)} บ.` : "-"}
              {contractAmount > 0 && <span className="ml-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{sheet.contract.vat > 0 ? "รวม VAT" : "ไม่รวม VAT"}</span>}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate" title={contractSourceLabel}>
              {contractSourceLabel}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-3 border border-slate-200/80 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400 font-semibold">งบประมาณควบคุม (Budget)</div>
            <div className="text-base font-black font-mono text-indigo-700 dark:text-indigo-400 mt-0.5 tabular-nums">
              {baht(totalBudget)} บ.
            </div>
            <div className="text-xs text-slate-400 dark:text-slate-500">
              {budgetFromItemsOnly ? "รวมจากรายการงบประมาณ" : getNumberUnitLabel(totalBudget) || "งบตั้งต้นโครงการ"}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-3 border border-slate-200/80 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400 font-semibold">กำไรขั้นต้นคาดการณ์ (ก่อน VAT)</div>
            <div className={`text-base font-black font-mono mt-0.5 tabular-nums ${projectedGrossMargin >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}`}>
              {contractAmount > 0 ? `${baht(projectedGrossMargin)} บ.` : "-"}
            </div>
            <div className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
              {contractAmount > 0 ? `อัตรากำไร: ${projectedGrossMarginPct}%` : "รอเชื่อมใบเสนอราคา/สัญญา"}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-3 border border-slate-200/80 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400 font-semibold">ระยะเวลาโครงการ</div>
            <div className="text-sm font-bold text-slate-800 dark:text-slate-200 mt-1 truncate">
              {project.start_date || project.end_date
                ? `${project.start_date || "-"} ถึง ${project.end_date || "-"}`
                : "ยังไม่ได้กำหนดวันเริ่ม-สิ้นสุด"}
            </div>
            <div className="text-xs text-slate-400 dark:text-slate-500">
              {durationDays ? `ระยะเวลาตามแผน ${durationDays} วัน` : "แก้ไขได้ในหน้าข้อมูลโครงการ"}
            </div>
          </div>
        </div>
      </div>

      {costWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3 text-sm text-amber-800 dark:text-amber-300">
          อ่านข้อมูลบางส่วนไม่สำเร็จ ยอดอาจไม่ครบ: {costWarnings.join(" · ")}
        </div>
      )}

      {actionError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800 flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError("")} className="text-rose-600 hover:underline">
            ปิด
          </button>
        </div>
      )}
      {actionSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 flex items-center justify-between">
          <span>{actionSuccess}</span>
          <button type="button" onClick={() => setActionSuccess("")} className="text-emerald-700 hover:underline">
            ปิด
          </button>
        </div>
      )}

      {/* 2. Four Budget Overview Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: งบประมาณโครงการรวม */}
        <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-white dark:bg-slate-900 p-5 shadow-2xs hover:border-indigo-500 hover:ring-2 hover:ring-indigo-500/20 transition-all">
          <div className="flex items-center justify-between text-sm font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            <span>1. งบประมาณโครงการรวม</span>
            <DollarSign className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 dark:text-white font-mono flex items-baseline gap-1.5 tabular-nums">
            <span>{baht(totalBudget)}</span>
            <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm text-slate-600 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2">
            <span>จัดสรรรายหมวดแล้ว:</span>
            <span className="font-bold text-slate-900 dark:text-slate-200">{baht(allocatedBudget)} บ.</span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-indigo-600 dark:bg-indigo-500 rounded-full"
              style={{ width: `${totalBudget > 0 ? Math.min((allocatedBudget / totalBudget) * 100, 100) : 0}%` }}
            />
          </div>
        </div>

        {/* Card 2: ต้นทุนใช้จริง (Actual) */}
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800/80 bg-white dark:bg-slate-900 p-5 shadow-2xs hover:border-amber-500 hover:ring-2 hover:ring-amber-500/20 transition-all">
          <div className="flex items-center justify-between text-sm font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
            <span>2. ต้นทุนใช้จริง (Actual)</span>
            <ShoppingCart className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-black text-amber-900 dark:text-amber-300 font-mono flex items-baseline gap-1.5 tabular-nums">
            <span>{baht(totalActualSpent)}</span>
            <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm text-slate-600 dark:text-slate-400 border-t border-amber-100 dark:border-amber-950/60 pt-2">
            <span>อัตราการใช้งบ:</span>
            <span className="font-bold text-amber-800 dark:text-amber-400">{budgetUsagePct}%</span>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            PO {baht(poTotalSpent)} · EXP {baht(expTotalSpent)} · สโตร์ {netStoreDelta < 0 ? `-${baht(Math.abs(netStoreDelta))}` : baht(netStoreCost)} · หน้างาน {baht(siteTotalSpent)}
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-amber-100 dark:bg-amber-950/60">
            <div
              className={`h-full rounded-full ${Number(budgetUsagePct) > 90 ? "bg-rose-500" : "bg-amber-500"}`}
              style={{ width: `${Math.min(Number(budgetUsagePct), 100)}%` }}
            />
          </div>
        </div>

        {/* Card 3: งบคงเหลือ (Remaining) */}
        <div className="rounded-2xl border border-emerald-300 dark:border-emerald-800/80 bg-white dark:bg-slate-900 p-5 shadow-2xs hover:border-emerald-500 hover:ring-2 hover:ring-emerald-500/20 transition-all">
          <div className="flex items-center justify-between text-sm font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
            <span>3. งบคงเหลือ (Remaining)</span>
            <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className={`mt-2 text-2xl font-black font-mono flex items-baseline gap-1.5 tabular-nums ${remainingBudget >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
            <span>{baht(remainingBudget)}</span>
            <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm text-slate-600 dark:text-slate-400 border-t border-emerald-100 dark:border-emerald-950/60 pt-2">
            <span>คงเหลือคิดเป็น:</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-300">
              {totalBudget > 0 ? ((remainingBudget / totalBudget) * 100).toFixed(1) : "0.0"}%
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-emerald-100 dark:bg-emerald-950/60">
            <div
              className="h-full bg-emerald-500 rounded-full"
              style={{ width: `${totalBudget > 0 ? Math.max(Math.min((remainingBudget / totalBudget) * 100, 100), 0) : 0}%` }}
            />
          </div>
        </div>

        {/* Card 4: สถานะคุมต้นทุน & รายรับ */}
        <div className="rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xs hover:border-slate-500 hover:ring-2 hover:ring-slate-500/20 transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              <span>4. สถานะคุมต้นทุน &amp; รายรับ</span>
              {remainingBudget >= 0 ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              )}
            </div>
            <div className="mt-2">
              <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-bold ${remainingBudget < 0
                  ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
                  : Number(budgetUsagePct) > 85
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                    : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                }`}>
                {remainingBudget < 0 ? "ใช้เกินงบประมาณ (Over Budget)" : Number(budgetUsagePct) > 85 ? "ใช้ใกล้เต็มงบ (>85%)" : "ควบคุมงบได้ตามแผน (On Track)"}
              </span>
            </div>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2 space-y-0.5">
            <div>PO จริง {activePOs.length} ใบ · EXP {activeExpenses.length} ใบ · เบิกสโตร์ {stockIssues.filter(isStockIssuePosted).length} ครั้ง</div>
            <div>วางบิลลูกค้า {baht(billedTotal)} บ. (รับชำระแล้ว {baht(collectedTotal)} บ.)</div>
          </div>
        </div>
      </div>

      {/* 3. Detailed Budget Section: Categories & Itemized Equipment Details */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                รายละเอียดหมวดงบประมาณโครงการ (Budget Categories & Details)
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                แจกแจงงบประมาณรายหมวดและดึงยอดใช้จ่ายจริงจาก PO, ใบสำคัญจ่าย EXP และการเบิก-คืนสโตร์แบบเรียลไทม์
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center flex-wrap">
            <div className="flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-sm font-bold border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode("categories")}
                className={`rounded-lg px-3 py-1.5 transition ${viewMode === "categories"
                    ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
              >
                สรุปภาพรวม 6 หมวด
              </button>
              <button
                type="button"
                onClick={() => { setItemFilter(null); setViewMode("itemized"); }}
                className={`rounded-lg px-3 py-1.5 transition ${viewMode === "itemized"
                    ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
              >
                รายการงบย่อย ({items.length})
              </button>
            </div>

            {canEdit && !isSimulation && activeBoq && (
              <button
                type="button"
                disabled={importingBoq}
                onClick={handleImportFromBoq}
                className="flex items-center gap-1.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 px-3 py-2 text-sm font-semibold text-sky-800 dark:text-sky-300 transition shadow-2xs"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{importingBoq ? "กำลังนำเข้า..." : "ดึงงบจาก BOQ"}</span>
              </button>
            )}

            {canEdit && (
              <button
                type="button"
                onClick={() => setShowAddForm(!showAddForm)}
                className="flex items-center gap-1.5 rounded-lg bg-hivis hover:bg-amber-400 px-3.5 py-2 text-sm font-semibold text-slate-900 transition shadow-2xs border border-amber-300 dark:text-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{showAddForm ? "ปิดฟอร์ม" : "เพิ่มรายการงบ"}</span>
              </button>
            )}
          </div>
        </div>

        {/* Add New Item Form Drawer */}
        {showAddForm && (
          <div className="mt-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 p-4 shadow-xs">
            <div className="font-bold text-sm text-amber-900 dark:text-amber-200 mb-3 flex items-center gap-1.5">
              <Plus className="h-4 w-4" />
              <span>เพิ่มรายการอุปกรณ์ / รายการงบประมาณใหม่</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6 text-sm">
              <div className="lg:col-span-2">
                <label className="block font-bold text-slate-700 mb-1 dark:text-slate-300">เลือกหมวดงบประมาณ *</label>
                <select
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 focus:border-hivis focus:outline-none dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {BUDGET_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <label className="block font-bold text-slate-700 mb-1 dark:text-slate-300">ชื่อรายการอุปกรณ์ / บริการ *</label>
                <input
                  className={fieldErrorClass(itemFormErrors.itemName, "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 focus:border-hivis focus:outline-none")}
                  placeholder="เช่น แผงโซลาร์เซลล์, ท่อ EMT, ค่าแรงติดตั้ง"
                  value={itemName}
                  onChange={(e) => {
                    setItemName(e.target.value);
                    if (itemFormErrors.itemName) setItemFormErrors((prev) => ({ ...prev, itemName: "" }));
                  }}
                />
                <FieldError error={itemFormErrors.itemName} />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 dark:text-slate-300">รหัสพัสดุ (ถ้ามี)</label>
                <input
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 focus:border-hivis focus:outline-none dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
                  placeholder="MAT-001"
                  value={itemCode}
                  onChange={(e) => setItemCode(e.target.value)}
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 dark:text-slate-300">จำนวน *</label>
                <input
                  className={fieldErrorClass(itemFormErrors.quantity, "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 focus:border-hivis focus:outline-none")}
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(e.target.value);
                    if (itemFormErrors.quantity) setItemFormErrors((prev) => ({ ...prev, quantity: "" }));
                  }}
                />
                <FieldError error={itemFormErrors.quantity} />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 dark:text-slate-300">หน่วย</label>
                <input
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 focus:border-hivis focus:outline-none dark:text-slate-100 dark:bg-slate-900 dark:border-slate-700"
                  placeholder="แผง / เครื่อง / ท่อน / งาน"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 dark:text-slate-300">ราคาต่อหน่วย (บาท) *</label>
                <input
                  className={fieldErrorClass(itemFormErrors.unitCost, "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 focus:border-hivis focus:outline-none")}
                  type="number"
                  placeholder="0.00"
                  value={unitCost}
                  onChange={(e) => {
                    setUnitCost(e.target.value);
                    if (itemFormErrors.unitCost) setItemFormErrors((prev) => ({ ...prev, unitCost: "" }));
                  }}
                />
                <FieldError error={itemFormErrors.unitCost} />
              </div>

              <div className="lg:col-span-2 flex items-end">
                <div className="text-sm text-slate-600 dark:text-slate-400">
                  รวมงบประมาณ: <strong className="text-slate-900 font-mono text-sm dark:text-slate-100">{baht((Number(quantity) || 1) * (Number(unitCost) || 0))}</strong> บาท
                </div>
              </div>

              <div className="lg:col-span-2 flex items-end justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm(false);
                    setItemFormErrors({});
                  }}
                  className="rounded-lg bg-slate-200 hover:bg-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="rounded-lg bg-hivis hover:bg-amber-400 px-4 py-1.5 text-sm font-semibold text-slate-900 shadow-xs dark:text-slate-100"
                >
                  บันทึกรายการ
                </button>
              </div>
            </div>
          </div>
        )}

        {/* View Mode 1: Category Summary */}
        {viewMode === "categories" ? (
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {categorySummary.map((cat, idx) => {
              const catPct = totalBudget > 0 ? ((cat.budgeted / totalBudget) * 100).toFixed(1) : "0.0";
              const usedPct = cat.budgeted > 0 ? ((cat.actualSpent / cat.budgeted) * 100).toFixed(1) : "0.0";
              const noBudget = cat.budgeted <= 0 && cat.actualSpent > 0;
              const catRemain = cat.budgeted - cat.actualSpent;

              return (
                <div
                  key={cat.name}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/80 p-4 flex flex-col justify-between transition hover:border-amber-300 dark:hover:border-amber-500/60 hover:bg-white dark:hover:bg-slate-800 hover:shadow-xs"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-slate-100 line-clamp-1" title={cat.name}>
                        {idx + 1}. {cat.name}
                      </span>
                      <span className="rounded-md bg-slate-200 dark:bg-slate-700 px-2 py-0.5 text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
                        {cat.itemsCount} รายการ
                      </span>
                    </div>

                    <div className="mt-3 text-lg font-black font-mono text-slate-900 dark:text-white">
                      {baht(cat.budgeted)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      สัดส่วน: {catPct}% ของงบโครงการรวม
                    </div>

                    <div className="mt-3 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">ใช้จริง/สั่งซื้อแล้ว:</span>
                        <span className="font-bold font-mono text-amber-800 dark:text-amber-400">{baht(cat.actualSpent)} บ. ({noBudget ? "ยังไม่ได้ตั้งงบ" : `${usedPct}%`})</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                        <div
                          className={`h-full ${Number(usedPct) > 90 ? "bg-rose-500" : "bg-amber-500"}`}
                          style={{ width: `${Math.min(Number(usedPct), 100)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                        <span>{catRemain >= 0 ? "คงเหลือในหมวด:" : "เกินงบ:"}</span>
                        <span className={`font-bold ${catRemain >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                          {baht(Math.abs(catRemain))} บ.
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                    <button
                      type="button"
                      onClick={() => { setItemFilter(cat.name); setViewMode("itemized"); }}
                      className="text-xs font-semibold text-amber-800 dark:text-amber-400 hover:underline flex items-center justify-between w-full"
                    >
                      <span>ดูรายการย่อย ({cat.itemsCount} รายการ)</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : items.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center text-sm text-slate-500 space-y-3 dark:text-slate-400 dark:bg-slate-800/60 dark:border-slate-700">
            <div>ยังไม่มีรายการงบประมาณย่อยในโครงการนี้</div>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowAddForm(true)}
                  className="rounded-lg bg-hivis px-3 py-1.5 font-semibold text-slate-900 hover:bg-amber-400 dark:text-slate-100"
                >
                  + เพิ่มรายการงบประมาณ
                </button>
              )}
              {canEdit && !isSimulation && activeBoq && (
                <button
                  type="button"
                  disabled={importingBoq}
                  onClick={handleImportFromBoq}
                  className="rounded-lg border border-sky-300 bg-white px-3 py-1.5 font-semibold text-sky-800 hover:bg-sky-50 dark:bg-slate-900"
                >
                  ดึงงบจาก {activeBoq.boq_no}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
          {itemFilter && (
            <div className="mt-5 flex items-center justify-between gap-2 text-sm">
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {itemFilter} ({shownItems.length} รายการ)
              </span>
              <button type="button" onClick={() => setItemFilter(null)} className="font-semibold text-amber-800 dark:text-amber-400 hover:underline">
                แสดงทุกหมวด
              </button>
            </div>
          )}
          <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="table-auto w-full text-left text-sm">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-3 px-3 whitespace-nowrap">หมวดงบประมาณ</th>
                    <th className="py-3 px-2 text-center whitespace-nowrap">รหัส</th>
                    <th className="py-3 px-3 min-w-[180px]">รายการอุปกรณ์ / บริการ</th>
                    <th className="py-3 px-2 text-right whitespace-nowrap">จำนวน</th>
                    <th className="py-3 px-2 text-center whitespace-nowrap">หน่วย</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">ราคา/หน่วย (บ.)</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">งบรวม (บ.)</th>
                    <th className="py-3 px-2 text-center whitespace-nowrap">อ้างอิง</th>
                    {canEdit && <th className="py-3 px-2 text-center w-20 whitespace-nowrap">จัดการ</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {shownItems.length === 0 && (
                    <tr>
                      <td colSpan={canEdit ? 9 : 8} className="py-6 text-center text-slate-500 dark:text-slate-400">ยังไม่มีรายการย่อยในหมวดนี้</td>
                    </tr>
                  )}
                  {shownItems.map((item) => {
                    const isRowEditing = editingId === item.id;
                    return (
                      <tr key={item.id} className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 transition ${isRowEditing ? "erp-input-row" : ""}`}>
                        <td className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-300 max-w-[160px]" title={item.category}>
                          {isRowEditing ? (
                            <select
                              className="w-full rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-700"
                              value={normalizeBudgetCategory(editItem.category)}
                              onChange={(e) => setEditItem({ ...editItem, category: e.target.value })}
                            >
                              {BUDGET_CATEGORIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                            </select>
                          ) : (
                            <span className="truncate block">{item.category}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono text-xs text-slate-500 dark:text-slate-400 font-bold">
                          {isRowEditing ? (
                            <input
                              className="w-20 rounded border border-slate-300 px-1.5 py-1 text-sm dark:border-slate-700"
                              value={editItem.item_code || ""}
                              onChange={(e) => setEditItem({ ...editItem, item_code: e.target.value })}
                            />
                          ) : (
                            item.item_code || "-"
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100 max-w-xs" title={item.item_name || item.category}>
                          {isRowEditing ? (
                            <input
                              className="w-full rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-700"
                              value={editItem.item_name || ""}
                              onChange={(e) => setEditItem({ ...editItem, item_name: e.target.value })}
                            />
                          ) : (
                            item.item_name || item.category
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-medium text-slate-800 dark:text-slate-200">
                          {isRowEditing ? (
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              className="w-20 rounded border border-slate-300 px-1.5 py-1 text-right text-sm dark:border-slate-700"
                              value={editItem.quantity ?? 1}
                              onChange={(e) => setEditItem({ ...editItem, quantity: e.target.value })}
                            />
                          ) : (
                            Number(item.quantity || 1).toLocaleString("th-TH")
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-center text-slate-500 dark:text-slate-400">
                          {isRowEditing ? (
                            <input
                              className="w-16 rounded border border-slate-300 px-1.5 py-1 text-center text-sm dark:border-slate-700"
                              value={editItem.unit || "รายการ"}
                              onChange={(e) => setEditItem({ ...editItem, unit: e.target.value })}
                            />
                          ) : (
                            item.unit || "รายการ"
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                          {isRowEditing ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              className="w-24 rounded border border-slate-300 px-1.5 py-1 text-right text-sm dark:border-slate-700"
                              value={editItem.unit_cost ?? editItem.budgeted_amount ?? 0}
                              onChange={(e) => setEditItem({ ...editItem, unit_cost: e.target.value })}
                            />
                          ) : (
                            baht(item.unit_cost || item.budgeted_amount)
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                          {isRowEditing
                            ? baht((Number(editItem.quantity) || 1) * (Number(editItem.unit_cost) || 0))
                            : baht(item.budgeted_amount)}
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          {item.po_ref && item.po_ref !== "-" ? (
                            <span className="text-xs font-mono font-semibold text-amber-800 dark:text-amber-300">
                              {item.po_ref}
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">-</span>
                          )}
                        </td>
                        {canEdit && (
                          <td className="py-2.5 px-2 text-center">
                            {isRowEditing ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSaveEdit(item.id)}
                                  className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-50"
                                  title="บันทึก"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(null);
                                    setEditItem(null);
                                  }}
                                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400"
                                  title="ยกเลิก"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(item)}
                                  className="rounded-lg p-1 text-slate-400 hover:text-amber-700 transition dark:text-slate-500"
                                  title="แก้ไขรายการ"
                                >
                                  <Edit2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveItem(item.id)}
                                  className="rounded-lg p-1 text-slate-400 hover:text-rose-600 transition dark:text-slate-500"
                                  title="ลบรายการ"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
          </div>
          </>
        )}
      </div>

      {/* 4. Cross-Department Connected Live Documents */}
      <div className="space-y-4">
        {/* Controls Bar for Document Limits */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3 shadow-2xs">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
              เอกสารเชื่อมโยงโครงการ 4 ฝ่าย (Connected Live Documents)
            </span>
            <span className="text-sm text-slate-400 dark:text-slate-500">•</span>
            <span className="text-sm text-slate-500 dark:text-slate-400">
              เลือกจำนวนลำดับที่ต้องการดูพร้อมกันให้เท่ากันทุกกรอบ
            </span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-slate-500 dark:text-slate-400 font-medium">แสดงจำนวน:</span>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700">
              {[3, 5, 10, 0].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setDocLimit(num)}
                  className={`rounded-lg px-2.5 py-1 text-sm font-semibold transition ${docLimit === num
                      ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                >
                  {num === 0 ? "ทั้งหมด" : `${num} รายการ`}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Box 1: BOQ & Quotations */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">งานขาย: BOQ & ใบเสนอราคาโครงการ</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">BOQ {boqs.length} ฉบับ · ใบเสนอราคา {quotations.length} ฉบับ</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Link to={`/boq/new?project_id=${id}`} className="text-sky-700 dark:text-sky-400 hover:underline">+ BOQ</Link>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <Link to={`/quotations/new?project_id=${id}`} className="text-sky-700 dark:text-sky-400 hover:underline">+ ใบเสนอราคา</Link>
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                {(docLimit > 0 ? quotations.slice(0, docLimit) : quotations).map((qt) => (
                  <Link
                    key={qt.id}
                    to={`/quotations/${qt.id}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:bg-sky-50/40 dark:hover:bg-slate-800/60 transition flex items-center justify-between"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-sky-100 dark:bg-sky-950 px-1.5 py-0.5 text-xs font-black text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800">QT</span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{qt.quotation_no}</span>
                        <span className="text-xs text-slate-400 font-mono dark:text-slate-500">{qt.issue_date}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-700 dark:text-slate-300 mt-1 truncate">
                        {qt.customer_name || "ลูกค้าโครงการ"} {qt.approved_po_no ? `· PO ลูกค้า: ${qt.approved_po_no}` : ""}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                        {baht(qt.grand_total > 0 ? qt.grand_total : qt.total_amount)} บ.
                      </div>
                      <span className="inline-block rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[9px] font-bold text-slate-700 dark:text-slate-300">
                        {qt.status}
                      </span>
                    </div>
                  </Link>
                ))}

                {(docLimit > 0 && quotations.length < docLimit
                  ? boqs.slice(0, docLimit - quotations.length)
                  : docLimit === 0
                    ? boqs
                    : []
                ).map((b) => (
                  <Link
                    key={b.id}
                    to={`/boq/${b.id}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:bg-amber-50/40 dark:hover:bg-slate-800/60 transition flex items-center justify-between"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-xs font-black text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">BOQ</span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{b.boq_no}</span>
                        {isCancelledStatus(b.status) && <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">ยกเลิก</span>}
                      </div>
                      <div className="text-sm font-semibold text-slate-700 dark:text-slate-300 mt-1 truncate">{b.title}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">ขาย {baht(b.grand_total)} บ.</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">ต้นทุน {baht(b.total_cost)} บ.</div>
                    </div>
                  </Link>
                ))}

                {quotations.length === 0 && boqs.length === 0 && (
                  <div className="py-12 text-center text-slate-400 dark:text-slate-500 text-sm">ยังไม่มี BOQ หรือใบเสนอราคาที่ผูกกับโครงการนี้</div>
                )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm text-slate-500 dark:text-slate-400">
              <span>รวม {quotations.length + boqs.length} รายการ</span>
              <Link to="/quotations" className="font-bold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1">
                <span>ไปที่งานเสนอราคา</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          {/* Box 2: PR & PO */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    <ShoppingCart className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">จัดซื้อ: ใบขอซื้อ (PR) & ใบสั่งซื้อ (PO)</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">PR {purchaseRequisitions.length} ใบ · PO ใช้งาน {activePOs.length}/{purchaseOrders.length} ใบ</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Link to={`/purchasing/pr/new?project=${id}`} className="text-amber-800 dark:text-amber-400 hover:underline">+ PR</Link>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <Link to={`/purchasing/po/new?project=${id}`} className="text-amber-800 dark:text-amber-400 hover:underline">+ PO</Link>
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                {(docLimit > 0 ? purchaseOrders.slice(0, docLimit) : purchaseOrders).map((po) => {
                  const cancelled = isCancelledStatus(po.status);
                  const poAmt = Number(po.grand_total > 0 ? po.grand_total : po.total_amount || 0);
                  return (
                    <Link
                      key={po.id || po.po_no}
                      to={po.id ? `/purchasing/po/${po.id}` : "/purchasing"}
                      className={`rounded-xl border p-3 transition flex items-center justify-between ${cancelled ? "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 opacity-60" : "border-slate-200 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/60"
                        }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-xs font-black text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">PO</span>
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{po.po_no}</span>
                          <span className="text-xs text-slate-400 font-mono dark:text-slate-500">{po.order_date}</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-800 dark:text-slate-300 mt-1 truncate">
                          {po.custom_vendor_name || po.vendors?.vendor_name || po.vendor_name || "ผู้จำหน่ายวัสดุ"}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">{baht(poAmt)} บ.</div>
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[9px] font-bold ${cancelled
                            ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                            : po.status === "รับของครบ" || po.status === "received"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          }`}>
                          {po.status_th || po.status || "สั่งซื้อแล้ว"}
                        </span>
                      </div>
                    </Link>
                  );
                })}

                {(docLimit > 0 && purchaseOrders.length < docLimit
                  ? purchaseRequisitions.slice(0, docLimit - purchaseOrders.length)
                  : docLimit === 0
                    ? purchaseRequisitions
                    : []
                ).map((pr) => (
                  <Link
                    key={pr.id}
                    to={`/purchasing/pr/${pr.id}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition flex items-center justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-200 dark:bg-slate-700 px-1.5 py-0.5 text-xs font-black text-slate-700 dark:text-slate-200">PR</span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{pr.pr_no}</span>
                        <span className="text-xs text-slate-400 font-mono dark:text-slate-500">{pr.request_date}</span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-1 truncate max-w-xs">{pr.notes || "ใบขอซื้อวัสดุโครงการ"}</div>
                    </div>
                    <span className="inline-block rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[9px] font-bold text-slate-700 dark:text-slate-300">
                      {pr.status}
                    </span>
                  </Link>
                ))}

                {purchaseOrders.length === 0 && purchaseRequisitions.length === 0 && (
                  <div className="py-12 text-center text-slate-400 dark:text-slate-500 text-sm">ยังไม่มีใบขอซื้อหรือใบสั่งซื้อที่ผูกกับโครงการนี้</div>
                )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm text-slate-500 dark:text-slate-400">
              <span>รวม {purchaseOrders.length + purchaseRequisitions.length} รายการ</span>
              <Link to="/purchasing" className="font-bold text-amber-800 dark:text-amber-400 hover:underline flex items-center gap-1">
                <span>ไปที่ฝ่ายจัดซื้อ</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          {/* Box 3: Expenses (EXP) & AR Invoices */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    <Receipt className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">บัญชี: ใบสำคัญจ่าย (EXP) & วางบิล (AR)</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">EXP {activeExpenses.length} ใบ · ใบแจ้งหนี้ลูกค้า {activeInvoices.length} ใบ</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Link to="/accounting/expenses" className="text-indigo-700 dark:text-indigo-400 hover:underline">ค่าใช้จ่าย</Link>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <Link to="/accounting/ar-aging" className="text-indigo-700 dark:text-indigo-400 hover:underline">ลูกหนี้ AR</Link>
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                {(docLimit > 0 ? expenses.slice(0, docLimit) : expenses).map((exp) => (
                  <Link key={exp.id || exp.expense_no} to={`/accounting/expenses/${exp.id}`} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition flex items-center justify-between">
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-blue-100 dark:bg-blue-950 px-1.5 py-0.5 text-xs font-black text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800">EXP</span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{exp.expense_no}</span>
                        <span className="text-xs text-slate-400 font-mono dark:text-slate-500">{exp.expense_date}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-800 dark:text-slate-300 mt-1 truncate">
                        {exp.description || exp.expense_category || "ค่าใช้จ่ายโครงการ"}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-sm text-indigo-900 dark:text-indigo-300 tabular-nums">{baht(exp.total_amount)} บ.</div>
                      <span className="inline-block rounded-md px-2 py-0.5 text-[9px] font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        {exp.status || "จ่ายเงินแล้ว"}
                      </span>
                    </div>
                  </Link>
                ))}

                {(docLimit > 0 && expenses.length < docLimit
                  ? salesInvoices.slice(0, docLimit - expenses.length)
                  : docLimit === 0
                    ? salesInvoices
                    : []
                ).map((inv) => (
                  <Link key={inv.id} to={`/sales/billing/${inv.id}`} className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/20 p-3 flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-emerald-100 dark:bg-emerald-950 px-1.5 py-0.5 text-xs font-black text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">INV</span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{inv.invoice_no}</span>
                        <span className="text-xs text-slate-400 font-mono dark:text-slate-500">{inv.issue_date}</span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                        รับชำระแล้ว {baht(inv.paid_amount)} / {baht(inv.total_amount)} บ.
                      </div>
                    </div>
                    <span className="inline-block rounded-full bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 px-2 py-0.5 text-[9px] font-bold text-emerald-800 dark:text-emerald-300">
                      {inv.status}
                    </span>
                  </Link>
                ))}

                {expenses.length === 0 && salesInvoices.length === 0 && (
                  <div className="py-12 text-center text-slate-400 dark:text-slate-500 text-sm">ยังไม่มีใบสำคัญจ่ายหรือใบแจ้งหนี้ที่ผูกกับโครงการนี้</div>
                )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm text-slate-500 dark:text-slate-400">
              <span>รวม {expenses.length + salesInvoices.length} รายการ</span>
              <Link to="/accounting" className="font-bold text-indigo-700 dark:text-indigo-400 hover:underline flex items-center gap-1">
                <span>ไปที่ฝ่ายบัญชี</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          {/* Box 4: Store Issues & Returns */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    <Warehouse className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">สโตร์: เบิก-คืนพัสดุเข้าหน้างาน</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      เบิก {baht(storeIssuedTotal)} บ. · คืนคลัง {baht(storeReturnedTotal)} บ. · สุทธิ {netStoreDelta < 0 ? `-${baht(Math.abs(netStoreDelta))}` : baht(netStoreCost)} บ.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-sm font-bold flex-wrap">
                  {canIssue && (
                    <>
                      <Link to={`/store/issue/new?project=${id}`} className="text-amber-700 dark:text-amber-400 hover:underline">+ เบิกพัสดุ</Link>
                      <span className="text-slate-300 dark:text-slate-700">|</span>
                    </>
                  )}
                  {canReturnStock && (
                    <>
                      <Link to={`/store/adjust?project=${id}&tab=return_stock`} className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline">
                        <RotateCcw className="h-3 w-3" />
                        <span>คืนคลัง</span>
                      </Link>
                      <span className="text-slate-300 dark:text-slate-700">|</span>
                    </>
                  )}
                  <Link to="/store/issues" className="text-slate-700 dark:text-slate-300 hover:underline flex items-center gap-1">
                    <span>ประวัติ</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                {(docLimit > 0 ? stockIssues.slice(0, docLimit) : stockIssues).map((iss) => {
                  const issTotal = (iss.stock_issue_items || []).reduce((s, li) => {
                    const uc = Number(li.unit_cost) > 0 ? Number(li.unit_cost) : Number(li.inventory_items?.avg_unit_cost || 0);
                    return s + Number(li.quantity || 0) * uc;
                  }, 0);
                  return (
                    <div key={iss.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-orange-100 dark:bg-orange-950 px-1.5 py-0.5 text-xs font-black text-orange-800 dark:text-orange-300 border border-orange-200 dark:border-orange-800">ISSUE</span>
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{iss.issue_no}</span>
                          <span className="text-xs text-slate-400 font-mono dark:text-slate-500">{iss.issue_date}</span>
                          {!isStockIssuePosted(iss) && (
                            <span className="text-xs font-bold text-amber-700 dark:text-amber-400">{iss.approval_status} · ยังไม่นับต้นทุน</span>
                          )}
                        </div>
                        <div className="text-sm text-slate-700 dark:text-slate-300 mt-1 truncate">
                          {(iss.stock_issue_items || []).length} รายการ {iss.notes ? `· ${iss.notes}` : ""}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono font-bold text-sm text-orange-800 dark:text-orange-400 tabular-nums">
                        -{baht(issTotal)} บ.
                      </div>
                    </div>
                  );
                })}

                {(docLimit > 0 && stockIssues.length < docLimit
                  ? stockAdjustments
                    .filter((adj) => Number(adj.qty_after || 0) > Number(adj.qty_before || 0))
                    .slice(0, docLimit - stockIssues.length)
                  : docLimit === 0
                    ? stockAdjustments.filter((adj) => Number(adj.qty_after || 0) > Number(adj.qty_before || 0))
                    : []
                ).map((ret) => {
                  const qtyReturned = Number(ret.qty_after || 0) - Number(ret.qty_before || 0);
                  const retUnitCost = Number(ret.unit_cost) > 0 ? Number(ret.unit_cost) : Number(ret.inventory_items?.avg_unit_cost || 0);
                  const retValue = qtyReturned * retUnitCost;
                  return (
                    <div key={ret.id} className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-emerald-100 dark:bg-emerald-950 px-1.5 py-0.5 text-xs font-black text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">คืนคลัง</span>
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-200">{ret.adj_no}</span>
                        </div>
                        <div className="text-sm text-slate-700 dark:text-slate-300 mt-1 truncate">
                          {ret.inventory_items?.item_name || "วัสดุคืนคลัง"} ({qtyReturned} {ret.inventory_items?.unit || "หน่วย"})
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums">
                        +{baht(retValue)} บ.
                      </div>
                    </div>
                  );
                })}

                {stockIssues.length === 0 && stockAdjustments.length === 0 && (
                  <div className="py-12 text-center text-slate-400 dark:text-slate-500 text-sm">ยังไม่มีประวัติเบิก-คืนพัสดุสำหรับโครงการนี้</div>
                )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm text-slate-500 dark:text-slate-400">
              <span>รวม {stockIssues.length + stockAdjustments.length} รายการ</span>
              <Link to="/store" className="font-bold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1">
                <span>ไปที่คลังและสโตร์</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
