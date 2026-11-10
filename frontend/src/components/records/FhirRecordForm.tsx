"use client";

import { useId, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  ALLERGY_CRITICALITIES,
  BLOOD_TYPES,
  ICD10_VN_COMMON,
  isValidIcd10Code,
  isValidLoincCode,
  LOINC_COMMON,
  OBSERVATION_INTERPRETATIONS,
  VN_PHONE_REGEX,
} from "@healthchain/shared/fhir";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  emptyObservation,
  rowKey,
  type AllergyRow,
  type EmergencyForm,
  type FormCategory,
  type ObservationRow,
  type PrescriptionForm,
  type RecordFormState,
  type ReportForm,
} from "@/lib/fhirForm";
import { cn } from "@/lib/utils";

const INTERP_VI: Record<(typeof OBSERVATION_INTERPRETATIONS)[number], string> = {
  Normal: "Bình thường",
  Low: "Thấp",
  High: "Cao",
  Critical: "Nguy hiểm",
  Abnormal: "Bất thường",
};
const CRIT_VI: Record<(typeof ALLERGY_CRITICALITIES)[number], string> = {
  high: "Nguy hiểm cao",
  low: "Mức thấp",
  "unable-to-assess": "Chưa đánh giá",
};
const ICD_ENTRIES = Object.entries(ICD10_VN_COMMON);
const LOINC_ENTRIES = Object.entries(LOINC_COMMON);

function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {children}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function Section({ title, description, children, action }: { title: string; description?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <fieldset className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <legend className="font-semibold">{title}</legend>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </fieldset>
  );
}

function IcdInput({
  code,
  display,
  onChange,
  required,
  idPrefix,
}: {
  code: string;
  display: string;
  onChange: (code: string, display: string) => void;
  required?: boolean;
  idPrefix: string;
}) {
  const listId = `${idPrefix}-icd-list`;
  const c = code.trim().toUpperCase();
  const err = c && !isValidIcd10Code(c) ? "Mã ICD-10 không hợp lệ (vd: I10, E11, Z00.0)" : null;
  return (
    <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
      <Field label="Mã ICD-10" htmlFor={`${idPrefix}-icd`} error={err} required={required}>
        <Input
          id={`${idPrefix}-icd`}
          list={listId}
          value={code}
          placeholder="vd: I10"
          autoComplete="off"
          onChange={(e) => {
            const next = e.target.value.toUpperCase();
            const known = ICD10_VN_COMMON[next.trim()];
            onChange(next, known && !display.trim() ? known : display);
          }}
        />
        <datalist id={listId}>
          {ICD_ENTRIES.map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </datalist>
      </Field>
      <Field label="Tên bệnh" htmlFor={`${idPrefix}-icd-name`} required={required || !!code.trim()}>
        <Input id={`${idPrefix}-icd-name`} value={display} onChange={(e) => onChange(code, e.target.value)} placeholder="Tự điền khi chọn mã thông dụng" />
      </Field>
    </div>
  );
}

function ObservationEditor({ row, index, onChange, onRemove }: { row: ObservationRow; index: number; onChange: (r: ObservationRow) => void; onRemove: () => void }) {
  const id = useId();
  const code = row.loinc.trim();
  const loincErr = code && !isValidLoincCode(code) ? "Mã LOINC sai định dạng hoặc sai chữ số kiểm tra (vd: 2345-7)" : null;
  const set = (patch: Partial<ObservationRow>) => onChange({ ...row, ...patch });
  return (
    <div className="space-y-3 rounded-lg border border-dashed p-3 sm:p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-muted-foreground">Chỉ số #{index + 1}</p>
        <Button type="button" variant="ghost" size="icon-sm" onClick={onRemove} aria-label={`Xóa chỉ số ${index + 1}`}>
          <Trash2 aria-hidden />
        </Button>
      </div>
      <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)]">
        <Field label="Mã LOINC" htmlFor={`${id}-loinc`} error={loincErr} required>
          <Input
            id={`${id}-loinc`}
            list={`${id}-loinc-list`}
            value={row.loinc}
            placeholder="vd: 2345-7"
            autoComplete="off"
            onChange={(e) => {
              const v = e.target.value.trim();
              const known = LOINC_COMMON[v];
              set({ loinc: e.target.value, loincDisplay: known ?? row.loincDisplay });
            }}
          />
          <datalist id={`${id}-loinc-list`}>
            {LOINC_ENTRIES.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </datalist>
        </Field>
        <Field label="Tên chỉ số (hiển thị)" htmlFor={`${id}-name`} hint={row.loincDisplay || undefined} required>
          <Input id={`${id}-name`} value={row.name} onChange={(e) => set({ name: e.target.value })} placeholder="vd: Glucose (Đường huyết đói)" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[140px_minmax(0,1fr)_120px_minmax(0,1fr)_170px]">
        <Field label="Loại kết quả" htmlFor={`${id}-kind`}>
          <Select value={row.kind} onValueChange={(v) => set({ kind: v as ObservationRow["kind"] })}>
            <SelectTrigger id={`${id}-kind`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="quantity">Định lượng</SelectItem>
              <SelectItem value="text">Định tính</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Giá trị" htmlFor={`${id}-value`} required>
          <Input
            id={`${id}-value`}
            inputMode={row.kind === "quantity" ? "decimal" : "text"}
            value={row.value}
            onChange={(e) => set({ value: e.target.value })}
            placeholder={row.kind === "quantity" ? "vd: 5.4" : "vd: Âm tính"}
          />
        </Field>
        {row.kind === "quantity" ? (
          <Field label="Đơn vị" htmlFor={`${id}-unit`} required>
            <Input id={`${id}-unit`} value={row.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="mmol/L" />
          </Field>
        ) : (
          <div className="hidden lg:block" />
        )}
        <Field label="Khoảng tham chiếu" htmlFor={`${id}-range`}>
          <Input id={`${id}-range`} value={row.range} onChange={(e) => set({ range: e.target.value })} placeholder="3.9 - 6.1 mmol/L" />
        </Field>
        <Field label="Đánh giá" htmlFor={`${id}-interp`}>
          <Select value={row.interpretation || "none"} onValueChange={(v) => set({ interpretation: v === "none" ? "" : (v as ObservationRow["interpretation"]) })}>
            <SelectTrigger id={`${id}-interp`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Không ghi</SelectItem>
              {OBSERVATION_INTERPRETATIONS.map((k) => (
                <SelectItem key={k} value={k}>
                  {INTERP_VI[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </div>
  );
}

function ReportFields({ category, value, onChange }: { category: FormCategory; value: ReportForm; onChange: (v: ReportForm) => void }) {
  const id = useId();
  const set = (patch: Partial<ReportForm>) => onChange({ ...value, ...patch });
  const obs = value.observations;
  return (
    <div className="space-y-5">
      <Section title="Thông tin báo cáo" description="HL7 FHIR R4 · DiagnosticReport">
        <Field label="Tên báo cáo / dịch vụ" htmlFor={`${id}-title`} required>
          <Input
            id={`${id}-title`}
            value={value.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder={category === "IMAGING" ? "vd: X-quang ngực thẳng" : category === "LAB_RESULT" ? "vd: Sinh hóa máu" : "vd: Khám nội tổng quát"}
          />
        </Field>
        <IcdInput idPrefix={id} code={value.icdCode} display={value.icdDisplay} onChange={(icdCode, icdDisplay) => set({ icdCode, icdDisplay })} />
        <Field label="Kết luận" htmlFor={`${id}-conclusion`}>
          <Textarea id={`${id}-conclusion`} rows={4} value={value.conclusion} onChange={(e) => set({ conclusion: e.target.value })} />
        </Field>
      </Section>
      <Section
        title="Kết quả xét nghiệm / chỉ số"
        description="Mỗi chỉ số dùng mã LOINC chuẩn quốc tế."
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ observations: [...obs, emptyObservation()] })}>
            <Plus aria-hidden /> Thêm chỉ số
          </Button>
        }
      >
        {obs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có chỉ số nào{category === "LAB_RESULT" ? " — phiếu xét nghiệm nên có ít nhất 1 chỉ số." : "."}</p>
        ) : (
          <div className="space-y-3">
            {obs.map((o, i) => (
              <ObservationEditor
                key={o.key}
                row={o}
                index={i}
                onChange={(r) => set({ observations: obs.map((x) => (x.key === o.key ? r : x)) })}
                onRemove={() => set({ observations: obs.filter((x) => x.key !== o.key) })}
              />
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

function PrescriptionFields({ value, onChange }: { value: PrescriptionForm; onChange: (v: PrescriptionForm) => void }) {
  const id = useId();
  const set = (patch: Partial<PrescriptionForm>) => onChange({ ...value, ...patch });
  const daysErr = value.durationDays.trim() && !/^[1-9][0-9]{0,3}$/.test(value.durationDays.trim()) ? "Số ngày phải là số nguyên dương" : null;
  return (
    <Section title="Đơn thuốc" description="HL7 FHIR R4 · MedicationRequest (mỗi hồ sơ một thuốc)">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Tên thuốc, hàm lượng" htmlFor={`${id}-med`} required>
          <Input id={`${id}-med`} value={value.medication} onChange={(e) => set({ medication: e.target.value })} placeholder="vd: Metformin 500mg" />
        </Field>
        <Field label="Liều dùng" htmlFor={`${id}-dose`} required>
          <Input id={`${id}-dose`} value={value.dosage} onChange={(e) => set({ dosage: e.target.value })} placeholder="vd: 1 viên sáng/tối sau ăn" />
        </Field>
        <Field label="Số ngày dùng" htmlFor={`${id}-days`} error={daysErr}>
          <Input id={`${id}-days`} inputMode="numeric" value={value.durationDays} onChange={(e) => set({ durationDays: e.target.value })} placeholder="vd: 30" />
        </Field>
        <Field label="Số lượng" htmlFor={`${id}-qty`}>
          <Input id={`${id}-qty`} value={value.quantity} onChange={(e) => set({ quantity: e.target.value })} placeholder="vd: 60 viên" />
        </Field>
      </div>
      <Field label="Lời dặn" htmlFor={`${id}-note`}>
        <Textarea id={`${id}-note`} rows={3} value={value.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </Section>
  );
}

function EmergencyFields({ value, onChange }: { value: EmergencyForm; onChange: (v: EmergencyForm) => void }) {
  const id = useId();
  const set = (patch: Partial<EmergencyForm>) => onChange({ ...value, ...patch });
  const phone = value.contactPhone.replace(/[\s.]/g, "");
  const phoneErr = phone && !VN_PHONE_REGEX.test(phone) ? "Số điện thoại di động Việt Nam không hợp lệ" : null;
  const updateAllergy = (k: string, patch: Partial<AllergyRow>) => set({ allergies: value.allergies.map((a) => (a.key === k ? { ...a, ...patch } : a)) });

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-warning/40 bg-warning-soft/60 p-4 text-[15px]">
        Gói sinh tồn CHỈ gồm nhóm máu, dị ứng, bệnh nền, thuốc đang dùng và người liên hệ — được mở cho bác sĩ cấp cứu khi bệnh nhân bất tỉnh. Không ghi
        chẩn đoán hay ghi chú nhạy cảm khác.
      </div>
      <Section title="Nhóm máu">
        <Field label="Nhóm máu" htmlFor={`${id}-blood`} required className="max-w-xs">
          <Select value={value.bloodType || undefined} onValueChange={(v) => set({ bloodType: v as EmergencyForm["bloodType"] })}>
            <SelectTrigger id={`${id}-blood`} className="w-full">
              <SelectValue placeholder="Chọn nhóm máu" />
            </SelectTrigger>
            <SelectContent>
              {BLOOD_TYPES.map((b) => (
                <SelectItem key={b} value={b}>
                  {b}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </Section>

      <Section
        title="Dị ứng"
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ allergies: [...value.allergies, { key: rowKey(), substance: "", criticality: "high", reaction: "" }] })}>
            <Plus aria-hidden /> Thêm dị ứng
          </Button>
        }
      >
        {value.allergies.length === 0 ? <p className="text-sm text-muted-foreground">Không ghi nhận dị ứng.</p> : null}
        {value.allergies.map((a, i) => (
          <div key={a.key} className="grid items-end gap-3 rounded-lg border border-dashed p-3 md:grid-cols-[minmax(0,1fr)_180px_minmax(0,1fr)_auto]">
            <Field label="Tác nhân" htmlFor={`${id}-al-${a.key}`} required>
              <Input id={`${id}-al-${a.key}`} value={a.substance} onChange={(e) => updateAllergy(a.key, { substance: e.target.value })} placeholder="vd: Penicillin" />
            </Field>
            <Field label="Mức độ" htmlFor={`${id}-alc-${a.key}`}>
              <Select value={a.criticality} onValueChange={(v) => updateAllergy(a.key, { criticality: v as AllergyRow["criticality"] })}>
                <SelectTrigger id={`${id}-alc-${a.key}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALLERGY_CRITICALITIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CRIT_VI[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Phản ứng" htmlFor={`${id}-alr-${a.key}`}>
              <Input id={`${id}-alr-${a.key}`} value={a.reaction} onChange={(e) => updateAllergy(a.key, { reaction: e.target.value })} placeholder="vd: Sốc phản vệ" />
            </Field>
            <Button type="button" variant="ghost" size="icon" aria-label={`Xóa dị ứng ${i + 1}`} onClick={() => set({ allergies: value.allergies.filter((x) => x.key !== a.key) })}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
      </Section>

      <Section
        title="Bệnh nền (ICD-10)"
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ conditions: [...value.conditions, { key: rowKey(), code: "", display: "" }] })}>
            <Plus aria-hidden /> Thêm bệnh nền
          </Button>
        }
      >
        {value.conditions.length === 0 ? <p className="text-sm text-muted-foreground">Không có bệnh nền.</p> : null}
        {value.conditions.map((c, i) => (
          <div key={c.key} className="flex items-end gap-2 rounded-lg border border-dashed p-3">
            <div className="min-w-0 flex-1">
              <IcdInput
                idPrefix={`${id}-cond-${c.key}`}
                code={c.code}
                display={c.display}
                required
                onChange={(code, display) => set({ conditions: value.conditions.map((x) => (x.key === c.key ? { ...x, code, display } : x)) })}
              />
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={`Xóa bệnh nền ${i + 1}`} onClick={() => set({ conditions: value.conditions.filter((x) => x.key !== c.key) })}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
      </Section>

      <Section
        title="Thuốc đang dùng"
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ medications: [...value.medications, { key: rowKey(), medication: "", dosage: "" }] })}>
            <Plus aria-hidden /> Thêm thuốc
          </Button>
        }
      >
        {value.medications.length === 0 ? <p className="text-sm text-muted-foreground">Không dùng thuốc thường xuyên.</p> : null}
        {value.medications.map((m, i) => (
          <div key={m.key} className="grid items-end gap-3 rounded-lg border border-dashed p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Field label="Tên thuốc" htmlFor={`${id}-m-${m.key}`} required>
              <Input
                id={`${id}-m-${m.key}`}
                value={m.medication}
                onChange={(e) => set({ medications: value.medications.map((x) => (x.key === m.key ? { ...x, medication: e.target.value } : x)) })}
              />
            </Field>
            <Field label="Liều dùng" htmlFor={`${id}-md-${m.key}`} required>
              <Input
                id={`${id}-md-${m.key}`}
                value={m.dosage}
                onChange={(e) => set({ medications: value.medications.map((x) => (x.key === m.key ? { ...x, dosage: e.target.value } : x)) })}
              />
            </Field>
            <Button type="button" variant="ghost" size="icon" aria-label={`Xóa thuốc ${i + 1}`} onClick={() => set({ medications: value.medications.filter((x) => x.key !== m.key) })}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
      </Section>

      <Section title="Người liên hệ khẩn cấp">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Họ tên & quan hệ" htmlFor={`${id}-cn`}>
            <Input id={`${id}-cn`} value={value.contactName} onChange={(e) => set({ contactName: e.target.value })} placeholder="vd: Nguyễn Thị Lan (Vợ)" />
          </Field>
          <Field label="Số điện thoại" htmlFor={`${id}-cp`} error={phoneErr}>
            <Input id={`${id}-cp`} type="tel" inputMode="tel" value={value.contactPhone} onChange={(e) => set({ contactPhone: e.target.value })} placeholder="09xxxxxxxx" />
          </Field>
        </div>
      </Section>
    </div>
  );
}

/** Biểu mẫu nhập hồ sơ chuẩn HL7 FHIR R4 theo danh mục (DiagnosticReport / MedicationRequest / Bundle Gói sinh tồn). */
export function FhirRecordForm({ category, value, onChange }: { category: FormCategory; value: RecordFormState; onChange: (v: RecordFormState) => void }) {
  if (category === "PRESCRIPTION") return <PrescriptionFields value={value.prescription} onChange={(prescription) => onChange({ ...value, prescription })} />;
  if (category === "EMERGENCY_SUMMARY") return <EmergencyFields value={value.emergency} onChange={(emergency) => onChange({ ...value, emergency })} />;
  return <ReportFields category={category} value={value.report} onChange={(report) => onChange({ ...value, report })} />;
}
