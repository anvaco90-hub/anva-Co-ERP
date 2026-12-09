import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { ensureCustomerByName } from "../../lib/contactsSync";
import CustomerSelectField from "../../components/CustomerSelectField";
import { STATUS_LABELS } from "../../lib/projects";
import { FieldError, fieldErrorClass } from "../../components/FieldError";
import { ArrowLeft, AlertCircle, Check } from "lucide-react";

const EMPTY = {
  project_code: "",
  project_name: "",
  client_name: "",
  site_address: "",
  budget_total: 0,
  start_date: "",
  end_date: "",
  status: "planning",
};

// ฟังก์ชันแปลงตัวเลขให้เป็นข้อความบอกหน่วย (เช่น พัน, หมื่น, แสน, ล้าน)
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

export default function ProjectForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(null);

  useEffect(() => {
    if (!id) return;
    supabase
      .from("projects")
      .select("*")
      .eq("id", id)
      .single()
      .then(({ data, error }) => {
        if (error) return setError("โหลดข้อมูลโครงการไม่สำเร็จ");
        setForm({
          ...EMPTY,
          ...data,
          start_date: data.start_date ?? "",
          end_date: data.end_date ?? "",
        });
        if (data.updated_at) setUpdatedAt(data.updated_at);
      });
  }, [id]);

  const set = (k) => (e) => {
    setForm({ ...form, [k]: e.target.value });
    if (errors[k]) {
      setErrors((prev) => ({ ...prev, [k]: "" }));
    }
  };

  async function save() {
    setError("");
    const newErrors = {};

    if (!form.project_code.trim()) {
      newErrors.project_code = "ช่องนี้ยังไม่กรอก ช่องว่างนะ (กรุณาระบุรหัสโครงการ)";
    }
    if (!form.project_name.trim()) {
      newErrors.project_name = "ช่องนี้ยังไม่กรอก ช่องว่างนะ (กรุณาระบุชื่อโครงการ)";
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      setError("ไม่สามารถบันทึกได้: มีช่องที่ยังไม่ได้กรอก (กรุณาตรวจสอบช่องที่มีข้อความเตือนสีแดง)");
      return;
    }

    setBusy(true);
    // ชื่อลูกค้าที่พิมพ์เองและยังไม่มีในระบบ -> สร้างเป็นลูกค้าใหม่
    await ensureCustomerByName(form.client_name).catch(() => null);
    const payload = {
      ...form,
      project_code: form.project_code.trim(),
      project_name: form.project_name.trim(),
      budget_total: Number(form.budget_total) || 0,
      start_date: form.start_date || null,
      end_date: form.end_date || null,
      updated_at: new Date().toISOString(), // บันทึกเวลาที่แก้ไขล่าสุด
    };
    delete payload.id;
    delete payload.created_at;

    const q = id
      ? supabase
          .from("projects")
          .update(payload)
          .eq("id", id)
          .select("id, updated_at")
          .single()
      : supabase.from("projects").insert(payload).select("id").single();
    const { data, error } = await q;
    setBusy(false);

    if (error) {
      setError(
        error.code === "23505"
          ? "รหัสโครงการนี้ถูกใช้แล้ว"
          : "บันทึกไม่สำเร็จ (ตรวจสอบสิทธิ์การใช้งาน)",
      );
      return;
    }
    navigate(`/projects/${data.id}`);
  }

  const valid = form.project_code.trim() && form.project_name.trim();

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-12">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to={id ? `/projects/${id}` : "/projects"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-2xs transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{id ? "กลับรายละเอียดโครงการ" : "กลับรายการโครงการ"}</span>
          </Link>
          <div>
            <h1 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
              {id ? "แก้ไขโครงการ" : "สร้างโครงการใหม่"}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              จัดการข้อมูลพื้นฐาน สัญญา และงบประมาณควบคุมโครงการก่อสร้าง/วิศวกรรม
            </p>
          </div>
        </div>
        {id && updatedAt && (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            แก้ไขล่าสุด: {new Date(updatedAt).toLocaleString("th-TH")}
          </span>
        )}
      </div>

      {/* Form Cards */}
      <div className="space-y-4">
        {/* Section 1: ข้อมูลระบุโครงการและลูกค้า */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs space-y-4">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              1. ข้อมูลพื้นฐานโครงการ (Basic Information)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              กำหนดรหัสโครงการ ชื่อโครงการ และผู้ว่าจ้าง/ลูกค้า
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                รหัสโครงการ *
              </label>
              <input
                className={fieldErrorClass(errors.project_code, "input text-xs font-mono font-bold w-full")}
                placeholder="เช่น PRJ-2026-001"
                value={form.project_code}
                onChange={set("project_code")}
              />
              <FieldError error={errors.project_code} />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                ชื่อโครงการ *
              </label>
              <input
                className={fieldErrorClass(errors.project_name, "input text-xs w-full")}
                placeholder="เช่น โครงการติดตั้งระบบโซลาร์เซลล์..."
                value={form.project_name}
                onChange={set("project_name")}
              />
              <FieldError error={errors.project_name} />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                ชื่อลูกค้า / ผู้ว่าจ้าง (Client / Customer)
              </label>
              <CustomerSelectField
                placeholder="ค้นหาจากสมุดรายชื่อ หรือพิมพ์ชื่อบริษัท/ผู้ว่าจ้าง..."
                value={form.client_name ?? ""}
                onChange={(val) => set("client_name")({ target: { value: val } })}
              />
            </div>
          </div>
        </div>

        {/* Section 2: งบประมาณและสถานที่ปฏิบัติงาน */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs space-y-4">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              2. งบประมาณและสถานที่ปฏิบัติงาน (Budget & Site Location)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              งบประมาณควบคุมเบื้องต้น และสถานที่ตั้งโครงการ
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                งบประมาณควบคุมรวม (บาท)
              </label>
              <input
                className="input text-xs font-mono font-bold tabular-nums w-full"
                type="number"
                min="0"
                step="0.01"
                value={form.budget_total}
                onChange={set("budget_total")}
              />
              {form.budget_total > 0 && (
                <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1 block">
                  {getNumberUnitLabel(form.budget_total)}
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                สถานะโครงการ
              </label>
              <select
                className="input text-xs w-full"
                value={form.status}
                onChange={set("status")}
              >
                {Object.entries(STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                ที่อยู่หน้างาน / สถานที่ติดตั้ง (Site Address)
              </label>
              <textarea
                className="input text-xs w-full leading-relaxed"
                rows={2}
                placeholder="ระบุที่ตั้งหน้างาน สถานที่ติดตั้ง หรือพิกัด..."
                value={form.site_address ?? ""}
                onChange={set("site_address")}
              />
            </div>
          </div>
        </div>

        {/* Section 3: แผนระยะเวลาดำเนินงาน */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xs space-y-4">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              3. กำหนดการและระยะเวลา (Timeline Schedule)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              กำหนดวันเริ่มต้นและวันสิ้นสุดตามสัญญา
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                วันเริ่มงาน (Start Date)
              </label>
              <input
                className="input text-xs w-full"
                type="date"
                value={form.start_date}
                onChange={set("start_date")}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                วันสิ้นสุด (End Date)
              </label>
              <input
                className="input text-xs w-full"
                type="date"
                value={form.end_date}
                onChange={set("end_date")}
              />
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3.5 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Actions bar */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs flex items-center justify-between gap-3">
          <Link
            to={id ? `/projects/${id}` : "/projects"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            ยกเลิก
          </Link>
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold"
            onClick={save}
            disabled={busy}
          >
            <Check className="h-4 w-4" />
            <span>{busy ? "กำลังบันทึก..." : id ? "บันทึกการแก้ไขโครงการ" : "ยืนยันสร้างโครงการ"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
