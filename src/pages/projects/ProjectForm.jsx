import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { ensureCustomerByName } from "../../lib/contactsSync";
import CustomerSelectField from "../../components/CustomerSelectField";
import { errorMessage } from "../../lib/permissions";
import { calcDurationDays, nextProjectCode, projectPayload } from "../../lib/projects";
import { ProjectStatusField } from "./ProjectStatusControl";
import { FieldError, fieldErrorClass } from "../../components/FieldError";
import Button from "../../components/common/Button";
import PageHeader from "../../components/common/PageHeader";
import CurrencyInput from "../../components/CurrencyInput";
import { AlertCircle, Briefcase, Check } from "lucide-react";

const EMPTY = {
  project_code: "",
  project_name: "",
  client_name: "",
  site_address: "",
  budget_total: "",
  start_date: "",
  end_date: "",
  status: "planning",
};

const LABEL = "mb-1 block text-sm font-semibold text-slate-700 dark:text-slate-300";

export default function ProjectForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [loaded, setLoaded] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(null);
  const [suggestedCode, setSuggestedCode] = useState("");

  useEffect(() => {
    if (!id) {
      supabase
        .from("projects")
        .select("project_code")
        .order("created_at", { ascending: false })
        .then(({ data }) => setSuggestedCode(nextProjectCode((data || []).map((p) => p.project_code))));
      return;
    }
    supabase
      .from("projects")
      .select("*")
      .eq("id", id)
      .single()
      .then(({ data, error }) => {
        if (error) return setError("โหลดข้อมูลโครงการไม่สำเร็จ");
        const row = {
          ...EMPTY,
          ...data,
          budget_total: Number(data.budget_total) || "",
          start_date: data.start_date ?? "",
          end_date: data.end_date ?? "",
        };
        setForm(row);
        setLoaded(row);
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
    if (id && !loaded) return setError("โหลดข้อมูลโครงการไม่สำเร็จ กรุณาโหลดหน้าใหม่ก่อนบันทึก");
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

    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      setError("ไม่สามารถบันทึกได้: วันสิ้นสุดอยู่ก่อนวันเริ่มงาน");
      return;
    }

    setBusy(true);
    // ชื่อลูกค้าที่พิมพ์เองและยังไม่มีในระบบ -> สร้างเป็นลูกค้าใหม่
    await ensureCustomerByName(form.client_name).catch(() => null);
    const payload = {
      ...projectPayload(form, loaded),
      updated_at: new Date().toISOString(), // บันทึกเวลาที่แก้ไขล่าสุด
    };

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
          : error.code === "PGRST116" // the update reached no row
            ? "บันทึกไม่สำเร็จ: ไม่มีสิทธิ์แก้ไขโครงการนี้ หรือโครงการถูกลบไปแล้ว"
            : `บันทึกไม่สำเร็จ: ${errorMessage(error)}`,
      );
      return;
    }
    navigate(`/projects/${data.id}`);
  }

  const durationDays = calcDurationDays(form.start_date, form.end_date);
  const backTo = id ? `/projects/${id}` : "/projects";

  return (
    <div className="mx-auto max-w-5xl space-y-3 pb-10">
      <PageHeader
        icon={Briefcase}
        title={id ? "แก้ไขโครงการ" : "สร้างโครงการใหม่"}
        subtitle={id && updatedAt ? `แก้ไขล่าสุด: ${new Date(updatedAt).toLocaleString("th-TH")}` : "กรอกเฉพาะช่องที่มี * ก็บันทึกได้ ที่เหลือเติมทีหลังได้"}
        actions={
          <>
            <Button as={Link} to={backTo} variant="secondary" size="sm">ยกเลิก</Button>
            <Button size="sm" loading={busy} icon={<Check className="h-4 w-4" />} onClick={save}>{id ? "บันทึก" : "สร้างโครงการ"}</Button>
          </>
        }
      />

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid gap-x-4 gap-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="project_code" className={LABEL}>รหัสโครงการ *</label>
          <input
            id="project_code"
            className={fieldErrorClass(errors.project_code, "erp-field font-mono font-bold")}
            placeholder="เช่น PRJ-2026-001"
            value={form.project_code}
            onChange={set("project_code")}
          />
          {suggestedCode && !form.project_code && (
            <button type="button" onClick={() => set("project_code")({ target: { value: suggestedCode } })} className="mt-1 cursor-pointer text-xs font-semibold text-sky-700 hover:underline dark:text-sky-400">
              ใช้รหัสถัดไป {suggestedCode}
            </button>
          )}
          <FieldError error={errors.project_code} />
        </div>
        <div className="lg:col-span-3">
          <label htmlFor="project_name" className={LABEL}>ชื่อโครงการ *</label>
          <input
            id="project_name"
            className={fieldErrorClass(errors.project_name, "erp-field")}
            placeholder="เช่น โครงการติดตั้งระบบโซลาร์เซลล์..."
            value={form.project_name}
            onChange={set("project_name")}
          />
          <FieldError error={errors.project_name} />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="client_name" className={LABEL}>ลูกค้า / ผู้ว่าจ้าง</label>
          <CustomerSelectField
            id="client_name"
            placeholder="ค้นหาจากสมุดรายชื่อ หรือพิมพ์ชื่อใหม่..."
            value={form.client_name ?? ""}
            onChange={(val) => set("client_name")({ target: { value: val } })}
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="site_address" className={LABEL}>ที่อยู่หน้างาน</label>
          <textarea
            id="site_address"
            className="erp-field"
            rows={1}
            placeholder="ที่ตั้ง สถานที่ติดตั้ง หรือพิกัด..."
            value={form.site_address ?? ""}
            onChange={set("site_address")}
          />
        </div>

        <div>
          <label htmlFor="budget_total" className={LABEL}>งบประมาณควบคุม (บาท)</label>
          <CurrencyInput id="budget_total" className="h-10" value={form.budget_total} onChange={(value) => set("budget_total")({ target: { value } })} />
        </div>
        <div>
          <label htmlFor="status" className={LABEL}>สถานะ</label>
          <ProjectStatusField id="status" value={form.status} onChange={(value) => set("status")({ target: { value } })} />
        </div>
        <div>
          <label htmlFor="start_date" className={LABEL}>วันเริ่มงาน</label>
          <input id="start_date" className="erp-field" type="date" value={form.start_date} onChange={set("start_date")} />
        </div>
        <div>
          <label htmlFor="end_date" className={LABEL}>วันสิ้นสุด</label>
          <input id="end_date" className="erp-field" type="date" value={form.end_date} onChange={set("end_date")} />
          {form.start_date && form.end_date && (
            <p className={`mt-1 text-xs ${durationDays ? "text-slate-500 dark:text-slate-400" : "font-semibold text-rose-600 dark:text-rose-400"}`}>
              {durationDays ? `รวม ${durationDays} วัน` : "วันสิ้นสุดอยู่ก่อนวันเริ่มงาน"}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
