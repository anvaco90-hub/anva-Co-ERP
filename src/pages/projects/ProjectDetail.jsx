import { confirmDanger } from '../../lib/confirmDialog'
import { rowClick } from "../../lib/rowClick";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { deleteProject, projectActionErrorText } from "../../lib/projectDelete";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { BUDGET_CATEGORIES, baht, calcDurationDays } from "../../lib/projects";
import { can } from "../../lib/permissions";
import { buildJobCostSheet, quotationChoices } from "../../lib/jobCostSheet";
import { loadProjectCost } from "../../lib/projectCostData";
import {
  boqImportedRows,
  budgetUnitCost,
  editedBudgetAmount,
  isCancelledStatus,
  normalizeBudgetCategory,
} from "../../lib/projectFinancials";
import ProjectStatusControl from "./ProjectStatusControl";
import { FieldError, fieldErrorClass } from "../../components/FieldError";
import {
  SIMULATED_PROJECTS,
  PROJECT_DETAILED_BUDGETS,
  SIMULATED_PURCHASE_ORDERS,
  SIMULATED_EXPENSES,
} from "../../lib/dashboardSimulationData";
import { buildProjectDocs } from "../../lib/projectDocs";
import { toast } from "../../lib/toast";
import { formatThaiDate } from "../../lib/accounting";
import Button from "../../components/common/Button";
import StatusBadge from "../../components/common/StatusBadge";
import StatusTabs from "../../components/common/StatusTabs";
import ProjectDocuments from "./ProjectDocuments";
import { AlertCircle, ArrowLeft, Calendar, Check, Download, Edit2, FileText, Layers, MapPin, Plus, Trash2, X } from "lucide-react";
import FilterSelect from '../../components/common/FilterSelect'
import Select from '../../components/common/Select'

const FORM_LABEL = "mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300";
const FORM_FIELD = "h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";


function UsageBar({ pct }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
      <div className={`h-full rounded-full ${pct > 90 ? "bg-rose-500" : "bg-amber-500"}`} style={{ width: `${Math.max(0, Math.min(pct, 100))}%` }} />
    </div>
  );
}

/** ตัวเลขสำคัญหนึ่งช่อง: ชื่อ, ยอด (บาท), คำอธิบายสั้น และแถบการใช้งบ (ถ้ามี) */
function Figure({ label, value, note, tone = "", bar = null }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`font-mono text-lg font-bold leading-snug tabular-nums ${tone}`}>{value}</div>
      <div className="truncate text-xs text-slate-500 dark:text-slate-400" title={typeof note === "string" ? note : undefined}>{note}</div>
      {bar != null && <div className="mt-1"><UsageBar pct={bar} /></div>}
    </div>
  );
}

async function safeListQuery(promise, label, warn) {
  try {
    const res = await promise;
    if (res?.error) {
      console.warn(`ProjectDetail [${label}] warning:`, res.error.message || res.error);
      warn.push(`${label}: ${res.error.message}`);
      return [];
    }
    return res?.data || [];
  } catch (err) {
    console.warn(`ProjectDetail [${label}] query failed:`, err);
    warn.push(`${label}: ${err.message}`);
    return [];
  }
}

export default function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const canEdit = can(profile.role, "projects");
  const canAccounting = can(profile.role, "accounting");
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
  const [addingItem, setAddingItem] = useState(false);
  const itemNameRef = useRef(null);

  // Editing state
  const [editingId, setEditingId] = useState(null);
  const [editItem, setEditItem] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setActionError("");
    try {
      const pRes = await supabase.from("projects").select("*").eq("id", id).maybeSingle();

      if (pRes.data) {
        setProject(pRes.data);
        setIsSimulation(false);

        const listWarnings = [];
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
            "งบประมาณ",
            listWarnings
          ),
          safeListQuery(
            supabase.from("purchase_requisitions").select("*").eq("project_id", id).order("request_date", { ascending: false }),
            "ใบขอซื้อ",
            listWarnings
          ),
          safeListQuery(
            supabase.from("purchase_orders").select("*, purchase_order_items(po_id, item_id)").eq("project_id", id).order("order_date", { ascending: false }),
            "ใบ PO",
            listWarnings
          ),
          safeListQuery(
            supabase.from("expenses").select("*").eq("project_id", id).order("expense_date", { ascending: false }),
            "ค่าใช้จ่าย",
            listWarnings
          ),
          safeListQuery(
            supabase.from("quotations").select("*").eq("project_id", id).order("issue_date", { ascending: false }),
            "ใบเสนอราคา",
            listWarnings
          ),
          safeListQuery(
            supabase.from("boqs").select("*").eq("project_id", id).order("created_at", { ascending: false }),
            "BOQ",
            listWarnings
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
            "ใบเบิกพัสดุ",
            listWarnings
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
            "คืนคลัง",
            listWarnings
          ),
          safeListQuery(
            supabase
              .from("sales_invoices")
              .select("id, invoice_no, issue_date, due_date, total_amount, paid_amount, remaining_amount, status, is_opening_balance")
              .eq("project_id", id)
              .order("issue_date", { ascending: false }),
            "ใบวางบิล",
            listWarnings
          ),
          loadProjectCost(id, { canSeeOffice: canAccounting }),
        ]);
        setCostInput(cost.input);
        setCostWarnings([...new Set([...listWarnings, ...cost.warnings])]);

        setItems(dbItems);
        setPurchaseRequisitions(dbPRs);
        setPurchaseOrders(dbPOs);
        const payById = Object.fromEntries((cost.input.expenses || []).map((e) => [e.id, e.pay_status]));
        setExpenses(dbExps.map((e) => ({ ...e, pay_status: payById[e.id] })));
        setQuotations(dbQuotes);
        setBoqs(dbBoqs);
        setStockIssues(dbIssues);
        setStockAdjustments(dbReturns);
        setSalesInvoices(dbInvoices);
        return;
      }

      // 22P02 = the id is not a uuid (demo ids); any other error is a failed load, not a missing project
      if (pRes.error && pRes.error.code !== "22P02") throw pRes.error;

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
  }, [id, canAccounting]);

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
  const stockInTotal = sheet.sources.stockIn;
  const expTotalSpent = sheet.sources.expense;
  const siteTotalSpent = sheet.sources.fleet + sheet.sources.labor + sheet.sources.retention + sheet.sources.payroll;
  const { netStoreCost, netStoreDelta, issuedTotal: storeIssuedTotal, returnedTotal: storeReturnedTotal, transferredOut: storeTransferredOut } = sheet.store;
  const totalActualSpent = sheet.directCost;
  const remainingBudget = sheet.remaining;
  const budgetUsagePct = sheet.usagePct.toFixed(1);
  const projectedGrossMargin = contractAmount > 0 ? sheet.projectedMargin : 0;
  const choices = quotationChoices(costInput.quotations);
  // the column comes with migration 197; before that there is nothing to save into
  const canChooseContract = canEdit && !isSimulation && choices.length > 0 && "contract_quotation_id" in (costInput.project || {});
  const { po: pendingPo, expense: pendingExp } = sheet.pending;
  const projectedGrossMarginPct = contractAmount > 0 ? ((projectedGrossMargin / contractAmount) * 100).toFixed(1) : "0.0";
  const billedTotal = sheet.billed.subtotal;
  const collectedTotal = sheet.received.subtotal;
  const categorySummary = sheet.categories.map((c) => ({ ...c, actualSpent: c.actual }));
  const shownItems = itemFilter ? items.filter((i) => normalizeBudgetCategory(i.category) === itemFilter) : items;

  const chooseContract = async (quotationId) => {
    const value = quotationId || null;
    const { error } = await supabase.from("projects").update({ contract_quotation_id: value }).eq("id", id).select("id").single();
    if (error) return setActionError(`เลือกใบเสนอราคาไม่สำเร็จ: ${error.message}`);
    setCostInput((c) => ({ ...c, project: { ...c.project, contract_quotation_id: value } }));
  };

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
    if (addingItem) return;
    setActionError("");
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

    setAddingItem(true);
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
      // ฟอร์มเปิดค้างและคงหมวดเดิม ให้กรอกรายการถัดไปต่อได้ทันที
      itemNameRef.current?.focus();
      toast("บันทึกรายการงบประมาณเรียบร้อยแล้ว", "success");
    } catch (err) {
      console.error("Add budget item error:", err);
      setActionError(`บันทึกรายการไม่สำเร็จ: ${err.message || "เกิดข้อผิดพลาด"}`);
    } finally {
      setAddingItem(false);
    }
  };

  const activeBoq = boqs.find((b) => !isCancelledStatus(b.status));

  // Handle importing budget items directly from latest active BOQ
  const handleImportFromBoq = async () => {
    const targetBoq = activeBoq;
    if (isSimulation || !targetBoq) return;
    const imported = boqImportedRows(items);
    if (imported.count > 0 && !await confirmDanger(`มี ${imported.count} รายการจาก ${imported.refs.join(", ")} อยู่แล้ว ถ้าดึง ${targetBoq.boq_no} จะเพิ่มทับ ไม่ได้แทนที่ งบอาจซ้ำ`, { title: "ดึงงบซ้ำ", confirmLabel: "ดึงเพิ่ม" })) return;

    setImportingBoq(true);
    setActionError("");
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

      // one statement: all rows are saved or none, so a retry after a failure cannot duplicate
      const { data: inserted, error: insErr } = await supabase.from("project_budget_items").insert(toInsert).select();
      if (insErr) throw insErr;

      setItems((prev) => [...prev, ...inserted]);
      toast(`นำเข้า ${inserted.length} รายการงบประมาณจาก ${targetBoq.boq_no} เรียบร้อยแล้ว`, "success");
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
    setEditItem({ ...item, unit_cost: budgetUnitCost(item) });
  };

  const handleSaveEdit = async (itemId) => {
    if (!editItem) return;
    setActionError("");
    const qty = Number(editItem.quantity) || 1;
    const cost = Number(editItem.unit_cost) || 0;
    const totalAmt = editedBudgetAmount(items.find((i) => i.id === itemId), editItem);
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
      toast("แก้ไขรายการงบประมาณเรียบร้อยแล้ว", "success");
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
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{actionError ? "โหลดข้อมูลไม่สำเร็จ" : "ไม่พบข้อมูลโครงการนี้ในระบบ"}</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {actionError || "โครงการอาจถูกลบไปแล้ว หรือรหัสโครงการในลิงก์ไม่ถูกต้อง"}
        </p>
        {actionError && (
          <button type="button" onClick={load} className="mx-auto block cursor-pointer text-sm font-semibold text-sky-700 hover:underline dark:text-sky-400">ลองใหม่</button>
        )}
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--primary-hover)]"
        >
          ← กลับหน้ารายการโครงการ
        </Link>
      </div>
    );
  }

  const docs = buildProjectDocs({ quotations, boqs, purchaseRequisitions, purchaseOrders, expenses, salesInvoices, stockIssues, stockAdjustments });
  const docActions = [
    { group: "sales", label: "+ BOQ", to: `/boq/new?project_id=${id}` },
    { group: "sales", label: "+ ใบเสนอราคา", to: `/quotations/new?project_id=${id}` },
    { group: "purchasing", label: "+ PR", to: `/purchasing/pr/new?project=${id}` },
    { group: "purchasing", label: "+ PO", to: `/purchasing/po/new?project=${id}` },
    canIssue && { group: "store", label: "+ เบิกพัสดุ", to: `/store/issue/new?project=${id}` },
    canReturnStock && { group: "store", label: "คืนคลัง", to: `/store/adjust?project=${id}&tab=return_stock` },
    { group: "accounting", label: "ค่าใช้จ่าย", to: "/accounting/expenses" },
    { group: "accounting", label: "ลูกหนี้ AR", to: "/accounting/ar-aging" },
    { group: "store", label: "ประวัติเบิก-คืน", to: "/store/issues" },
  ].filter(Boolean);
  const signedStore = netStoreDelta < 0 ? `-${baht(Math.abs(netStoreDelta))}` : baht(netStoreCost);
  const usage = Number(budgetUsagePct);
  const health = totalBudget <= 0
    ? ["ยังไม่ได้ตั้งงบ", "warning"]
    : remainingBudget < 0 ? ["ใช้เกินงบ", "danger"] : usage > 85 ? ["ใช้ใกล้เต็มงบ", "warning"] : ["อยู่ในงบ", "success"];
  const signTone = (n) => (n >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400");

  return (
    <div className="space-y-3 pb-10 text-slate-900 dark:text-slate-100">
      {/* 1. หัวโครงการและตัวเลขสำคัญ */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/projects" aria-label="กลับรายการโครงการ" title="กลับรายการโครงการ" className="rounded-lg border border-slate-300 p-2 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0 flex-1 basis-72">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold leading-tight">{project.project_name}</h1>
              <span className="rounded-md bg-sky-100 px-2 py-0.5 font-mono text-xs font-bold text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">{project.project_code}</span>
              {isSimulation && <StatusBadge status="warning" label="ข้อมูลจำลอง" />}
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span>ลูกค้า: <strong className="text-slate-800 dark:text-slate-200">{project.client_name || project.customer_name || "-"}</strong></span>
              <span className="flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 shrink-0" />
                {project.start_date || project.end_date ? `${formatThaiDate(project.start_date)} – ${formatThaiDate(project.end_date)}` : "ยังไม่กำหนดวัน"}
                {durationDays ? ` (${durationDays} วัน)` : ""}
              </span>
              <span className="flex min-w-0 items-center gap-1">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                {project.site_address || "ไม่ได้ระบุที่อยู่หน้างาน"}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ProjectStatusControl
              project={project}
              canEdit={canEdit && !isSimulation}
              onChanged={(status, updated_at) => setProject((p) => ({ ...p, status, updated_at }))}
            />
            {!isSimulation && (
              <Button as={Link} to={`/accounting/job-cost-sheet?project=${id}`} variant="secondary" size="sm" icon={<FileText className="h-4 w-4" />}>รายงานสรุป</Button>
            )}
            {canEdit && !isSimulation && (
              <Button as={Link} to={`/projects/${id}/edit`} variant="secondary" size="sm" icon={<Edit2 className="h-4 w-4" />}>แก้ไข</Button>
            )}
            {canEdit && !isSimulation && (
              <Button variant="secondary" size="sm" icon={<Trash2 className="h-4 w-4 text-rose-600" />} tooltip="ลบโครงการ (ลบได้เมื่อไม่มีเอกสารที่เกี่ยวข้อง)"
                onClick={async () => {
                  try {
                    const { deleted, cancelledAt } = await deleteProject(project);
                    if (deleted) navigate("/projects");
                    if (cancelledAt) setProject((p) => ({ ...p, status: "cancelled", updated_at: cancelledAt }));
                  } catch (err) {
                    toast(projectActionErrorText(err), "error");
                  }
                }}>ลบ</Button>
            )}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-200 pt-3 dark:border-slate-700 md:grid-cols-3 xl:grid-cols-6">
          <Figure label="มูลค่าสัญญา (ก่อน VAT)" value={contractAmount > 0 ? baht(contractAmount) : "-"}
            note={contractAmount > 0 ? `${sheet.contract.vat > 0 ? `รวม VAT ${baht(sheet.contract.total)}` : "ไม่มี VAT"} · ${contractSourceLabel}` : contractSourceLabel} />
          <Figure label="กำไรคาดการณ์ (ก่อน VAT)" value={contractAmount > 0 ? baht(projectedGrossMargin) : "-"} tone={contractAmount > 0 ? signTone(projectedGrossMargin) : ""}
            note={contractAmount > 0 ? `${projectedGrossMarginPct}% ของสัญญา` : "รอใบเสนอราคา/สัญญา"} />
          <Figure label="งบประมาณ" value={baht(totalBudget)} tone="text-indigo-700 dark:text-indigo-400"
            note={budgetFromItemsOnly ? "รวมจากรายการงบ" : `แบ่งเข้าหมวดแล้ว ${baht(allocatedBudget)}`} />
          <Figure label="ใช้จริง" value={baht(totalActualSpent)} tone="text-amber-700 dark:text-amber-400" note={`${budgetUsagePct}% ของงบ`} bar={usage} />
          <Figure label="งบคงเหลือ" value={baht(remainingBudget)} tone={signTone(remainingBudget)}
            note={<StatusBadge variant="plain" status={health[1]} label={health[0]} />} />
          <Figure label="วางบิลแล้ว (ก่อน VAT)" value={baht(billedTotal)} note={`รับเงินแล้ว ${baht(collectedTotal)}`} />
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          ใช้จริงมาจาก: PO {baht(poTotalSpent)}{stockInTotal > 0 && ` · รับเข้าสโตร์ตรง ${baht(stockInTotal)}`} · ค่าใช้จ่าย {baht(expTotalSpent)} · สโตร์ {signedStore} · หน้างาน {baht(siteTotalSpent)}
          {(pendingPo > 0 || pendingExp > 0) && (
            <span className="text-amber-700 dark:text-amber-400">
              {" "}| ในยอดนี้ค้าง: {[pendingPo > 0 && `PO ยังรับของไม่ครบ ${baht(pendingPo)}`, pendingExp > 0 && `ค่าใช้จ่ายยังไม่จ่าย ${baht(pendingExp)}`].filter(Boolean).join(" · ")}
            </span>
          )}
        </p>
        {canChooseContract && (
          <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            ใบเสนอราคาที่ใช้เป็นมูลค่าสัญญา (ยังไม่มีใบอนุมัติ)
            <Select className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              value={choices.some((q) => q.id === costInput.project.contract_quotation_id) ? costInput.project.contract_quotation_id : ""}
              onChange={(e) => chooseContract(e.target.value)}>
              <option value="">ใบล่าสุด ({choices[0].quotation_no})</option>
              {choices.map((q) => <option key={q.id} value={q.id}>{q.quotation_no} · {baht(q.grand_total || q.total_amount)}</option>)}
            </Select>
          </label>
        )}
      </section>

      {costWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
          อ่านข้อมูลบางส่วนไม่สำเร็จ ยอดอาจไม่ครบ: {costWarnings.join(" · ")}
        </div>
      )}
      {actionError && (
        <div role="alert" className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError("")} className="cursor-pointer hover:underline">ปิด</button>
        </div>
      )}

      {/* 2. งบประมาณรายหมวด / รายการงบย่อย */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            งบประมาณ
          </h2>
          <StatusTabs
            items={[{ key: "categories", label: "สรุปรายหมวด", count: categorySummary.length }, { key: "itemized", label: "รายการงบย่อย", count: items.length }]}
            value={viewMode}
            onChange={(key) => { setItemFilter(null); setViewMode(key); }}
          />
          {viewMode === "itemized" && items.length > 0 && (
            <FilterSelect
              value={itemFilter || ""}
              ariaLabel="กรองตามหมวดงบ"
              onChange={(v) => setItemFilter(v || null)}
              options={[{ value: '', label: 'ทุกหมวด' }, ...BUDGET_CATEGORIES.map((c) => ({ value: c, label: c }))]}
              className="w-64"
              buttonClassName="erp-field !h-8 !py-0.5"
            />
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canEdit && !isSimulation && activeBoq && (
              <Button variant="secondary" size="sm" loading={importingBoq} icon={<Download className="h-4 w-4" />} tooltip={`ดึงรายการจาก ${activeBoq.boq_no}`} onClick={handleImportFromBoq}>ดึงงบจาก BOQ</Button>
            )}
            {canEdit && (
              <Button size="sm" variant={showAddForm ? "secondary" : "primary"} icon={showAddForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                onClick={() => { setShowAddForm(!showAddForm); setItemFormErrors({}); if (itemFilter) setCategory(itemFilter); }}>
                {showAddForm ? "ปิดฟอร์ม" : "เพิ่มรายการงบ"}
              </Button>
            )}
          </div>
        </div>

        {showAddForm && (
          <div
            className="mt-3 grid grid-cols-2 items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/20 md:grid-cols-6 xl:grid-cols-12"
            onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && !e.nativeEvent.isComposing) handleAddItem(); }}
          >
            <label className="col-span-2 xl:col-span-3">
              <span className={FORM_LABEL}>หมวดงบ *</span>
              <Select className={FORM_FIELD} value={category} onChange={(e) => setCategory(e.target.value)}>
                {BUDGET_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </label>
            <label className="col-span-2 xl:col-span-3">
              <span className={FORM_LABEL}>ชื่อรายการ *</span>
              <input
                ref={itemNameRef}
                className={fieldErrorClass(itemFormErrors.itemName, FORM_FIELD)}
                placeholder="เช่น แผงโซลาร์เซลล์, ค่าแรงติดตั้ง"
                value={itemName}
                onChange={(e) => {
                  setItemName(e.target.value);
                  if (itemFormErrors.itemName) setItemFormErrors((prev) => ({ ...prev, itemName: "" }));
                }}
              />
              <FieldError error={itemFormErrors.itemName} />
            </label>
            <label>
              <span className={FORM_LABEL}>รหัสพัสดุ</span>
              <input className={FORM_FIELD} placeholder="ถ้ามี" value={itemCode} onChange={(e) => setItemCode(e.target.value)} />
            </label>
            <label>
              <span className={FORM_LABEL}>จำนวน *</span>
              <input
                className={`${fieldErrorClass(itemFormErrors.quantity, FORM_FIELD)} text-right`}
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
            </label>
            <label>
              <span className={FORM_LABEL}>หน่วย</span>
              <input className={FORM_FIELD} value={unit} onChange={(e) => setUnit(e.target.value)} />
            </label>
            <label className="xl:col-span-2">
              <span className={FORM_LABEL}>ราคา/หน่วย (บาท) *</span>
              <input
                className={`${fieldErrorClass(itemFormErrors.unitCost, FORM_FIELD)} text-right`}
                type="number"
                placeholder="0.00"
                value={unitCost}
                onChange={(e) => {
                  setUnitCost(e.target.value);
                  if (itemFormErrors.unitCost) setItemFormErrors((prev) => ({ ...prev, unitCost: "" }));
                }}
              />
              <FieldError error={itemFormErrors.unitCost} />
            </label>
            <div className="col-span-2 md:col-span-1">
              <span className={FORM_LABEL}>&nbsp;</span>
              <Button size="sm" className="h-9 w-full" loading={addingItem} onClick={handleAddItem}>บันทึก</Button>
            </div>
            <p className="col-span-full text-xs text-slate-600 dark:text-slate-400">
              รวม <strong className="font-mono text-slate-900 dark:text-slate-100">{baht((Number(quantity) || 0) * (Number(unitCost) || 0))}</strong> บาท · กด Enter เพื่อบันทึก แล้วกรอกรายการถัดไปได้เลย
            </p>
          </div>
        )}

        {viewMode === "categories" ? (
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-1.5">หมวดงบ</th>
                  <th className="w-20 px-3 py-1.5 text-right">รายการ</th>
                  <th className="w-36 px-3 py-1.5 text-right">งบ (บาท)</th>
                  <th className="w-20 px-3 py-1.5 text-right" title="สัดส่วนของงบโครงการรวม">สัดส่วน</th>
                  <th className="w-36 px-3 py-1.5 text-right">ใช้จริง (บาท)</th>
                  <th className="w-44 px-3 py-1.5">ใช้ไป</th>
                  <th className="w-36 px-3 py-1.5 text-right">คงเหลือ (บาท)</th>
                  {canEdit && <th className="w-24 px-3 py-1.5 text-center">จัดการ</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {categorySummary.map((cat, idx) => {
                  const usedPct = cat.budgeted > 0 ? (cat.actualSpent / cat.budgeted) * 100 : 0;
                  const remain = cat.budgeted - cat.actualSpent;
                  const empty = !cat.budgeted && !cat.actualSpent;
                  return (
                    <tr key={cat.name} className={`transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${empty ? "text-slate-400 dark:text-slate-500" : ""}`} {...rowClick(() => { setItemFilter(cat.name); setViewMode("itemized"); })}>
                      <td className="whitespace-nowrap px-3 py-1.5 font-semibold">
                        <button type="button" title="ดูรายการย่อยของหมวดนี้" onClick={() => { setItemFilter(cat.name); setViewMode("itemized"); }} className="cursor-pointer text-left hover:text-sky-700 hover:underline dark:hover:text-sky-400">
                          {idx + 1}. {cat.name}
                        </button>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{cat.itemsCount}</td>
                      <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">{baht(cat.budgeted)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{totalBudget > 0 ? ((cat.budgeted / totalBudget) * 100).toFixed(1) : "0.0"}%</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{baht(cat.actualSpent)}</td>
                      <td className="px-3 py-1.5">
                        {cat.budgeted <= 0 && cat.actualSpent > 0 ? (
                          <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">ยังไม่ได้ตั้งงบ</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <UsageBar pct={usedPct} />
                            <span className="w-12 shrink-0 text-right text-xs tabular-nums">{usedPct.toFixed(1)}%</span>
                          </div>
                        )}
                      </td>
                      <td className={`px-3 py-1.5 text-right font-mono font-semibold tabular-nums ${empty ? "" : signTone(remain)}`}>{baht(remain)}</td>
                      {canEdit && (
                        <td className="px-3 py-1.5 text-center">
                          <button type="button" aria-label={`จัดการรายการ ${cat.name}`} title="เพิ่ม แก้ไข ลบ รายการของหมวดนี้" onClick={() => { setItemFilter(cat.name); setViewMode("itemized"); }} className="cursor-pointer rounded-lg p-1 text-slate-400 transition hover:text-amber-700 dark:text-slate-500">
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {sheet.unallocated !== 0 && (
                  <tr className={sheet.unallocated < 0 ? "text-rose-700 dark:text-rose-400" : "text-slate-500 dark:text-slate-400"}>
                    <td className="whitespace-nowrap px-3 py-1.5 font-semibold">{sheet.unallocated < 0 ? "แบ่งเกินงบ" : "ยังไม่ได้แบ่งหมวด"}</td>
                    <td />
                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">{baht(sheet.unallocated)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{((sheet.unallocated / totalBudget) * 100).toFixed(1)}%</td>
                    <td />
                    <td />
                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">{baht(sheet.unallocated)}</td>
                    {canEdit && <td />}
                  </tr>
                )}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <td className="px-3 py-1.5">รวมทุกหมวด</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{items.length}</td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{baht(totalBudget)}</td>
                  <td />
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{baht(totalActualSpent)}</td>
                  <td />
                  <td className={`px-3 py-1.5 text-right font-mono tabular-nums ${signTone(remainingBudget)}`}>{baht(remainingBudget)}</td>
                  {canEdit && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
        ) : items.length === 0 ? (
          <p className="erp-empty">ยังไม่มีรายการงบย่อย {canEdit && `กด "เพิ่มรายการงบ"${activeBoq && !isSimulation ? ` หรือ "ดึงงบจาก BOQ" (${activeBoq.boq_no})` : ""}`}</p>
        ) : (
          <>
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="table-auto w-full text-left text-sm">
                <thead className="erp-thead">
                  <tr>
                    <th className="py-1.5 px-3 whitespace-nowrap">หมวดงบประมาณ</th>
                    <th className="py-1.5 px-2 text-center whitespace-nowrap">รหัส</th>
                    <th className="py-1.5 px-3 min-w-[180px]">รายการอุปกรณ์ / บริการ</th>
                    <th className="py-1.5 px-2 text-right whitespace-nowrap">จำนวน</th>
                    <th className="py-1.5 px-2 text-center whitespace-nowrap">หน่วย</th>
                    <th className="py-1.5 px-3 text-right whitespace-nowrap">ราคา/หน่วย (บ.)</th>
                    <th className="py-1.5 px-3 text-right whitespace-nowrap">งบรวม (บ.)</th>
                    <th className="py-1.5 px-2 text-center whitespace-nowrap">อ้างอิง</th>
                    {canEdit && <th className="py-1.5 px-2 text-center w-20 whitespace-nowrap">จัดการ</th>}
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
                        <td className="py-1.5 px-3 font-semibold text-slate-700 dark:text-slate-300 max-w-[160px]" title={item.category}>
                          {isRowEditing ? (
                            <Select
                              className="w-full rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-700"
                              value={normalizeBudgetCategory(editItem.category)}
                              onChange={(e) => setEditItem({ ...editItem, category: e.target.value })}
                            >
                              {BUDGET_CATEGORIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                            </Select>
                          ) : (
                            <span className="truncate block">{item.category}</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-center font-mono text-xs text-slate-500 dark:text-slate-400 font-bold">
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
                        <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100 max-w-xs" title={item.item_name || item.category}>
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
                        <td className="py-1.5 px-2 text-right tabular-nums font-mono font-medium text-slate-800 dark:text-slate-200">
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
                        <td className="py-1.5 px-2 text-center text-slate-500 dark:text-slate-400">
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
                        <td className="py-1.5 px-3 text-right tabular-nums font-mono text-slate-700 dark:text-slate-300">
                          {isRowEditing ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              className="w-24 rounded border border-slate-300 px-1.5 py-1 text-right text-sm dark:border-slate-700"
                              value={editItem.unit_cost ?? 0}
                              onChange={(e) => setEditItem({ ...editItem, unit_cost: e.target.value })}
                            />
                          ) : (
                            baht(budgetUnitCost(item))
                          )}
                        </td>
                        <td className="py-1.5 px-3 text-right tabular-nums font-mono font-bold text-slate-900 dark:text-slate-100">
                          {isRowEditing
                            ? baht(editedBudgetAmount(item, editItem))
                            : baht(item.budgeted_amount)}
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          {item.po_ref && item.po_ref !== "-" ? (
                            <span className="text-xs font-mono font-semibold text-amber-800 dark:text-amber-300">
                              {item.po_ref}
                            </span>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-600">-</span>
                          )}
                        </td>
                        {canEdit && (
                          <td className="py-1.5 px-2 text-center">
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
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800">
                  <tr>
                    <td colSpan={6} className="py-1.5 px-3">รวม {shownItems.length} รายการ</td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums">{baht(shownItems.reduce((sum, i) => sum + Number(i.budgeted_amount || 0), 0))}</td>
                    <td colSpan={canEdit ? 2 : 1} />
                  </tr>
                </tfoot>
              </table>
          </div>
          </>
        )}
      </section>

      {/* 3. เอกสารทุกฝ่ายที่ผูกกับโครงการ */}
      <ProjectDocuments
        docs={docs}
        actions={docActions}
        storeSummary={`เบิก ${baht(storeIssuedTotal)} · คืน ${baht(storeReturnedTotal)}${storeTransferredOut > 0 ? ` · ของที่ซื้อถูกโครงการอื่นเบิก ${baht(storeTransferredOut)}` : ''} · สุทธิ ${signedStore} บาท`}
      />
    </div>
  );
}
