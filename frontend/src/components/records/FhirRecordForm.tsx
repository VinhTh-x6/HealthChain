"use client";

import { useId, type ReactNode } from "react";
import { HeartPulse, Plus, Trash2 } from "lucide-react";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  emptyObservation,
  localDate,
  rowKey,
  vitalSignRows,
  type AllergyRow,
  type EmergencyForm,
  type FormCategory,
  type ImmunizationForm,
  type ObservationRow,
  type PrescriptionForm,
  type RecordFormState,
  type ReportForm,
} from "@/lib/fhirForm";
import { autoInterpretation } from "@/lib/records";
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
/** Gợi ý vắc xin thường gặp (Chương trình TCMR & dịch vụ) — bác sĩ vẫn gõ tự do tên thương mại, hàm lượng. */
const VACCINE_SUGGESTIONS: Array<[vaccine: string, disease: string]> = [
  ["Vắc xin viêm gan B", "Viêm gan B"],
  ["Vắc xin cúm mùa", "Cúm mùa"],
  ["Vắc xin uốn ván hấp phụ (VAT)", "Uốn ván"],
  ["Vắc xin sởi - quai bị - rubella (MMR)", "Sởi, quai bị, rubella"],
  ["Vắc xin phế cầu", "Bệnh do phế cầu"],
  ["Vắc xin HPV", "Ung thư cổ tử cung do HPV"],
  ["Vắc xin dại", "Bệnh dại"],
  ["Vắc xin COVID-19", "COVID-19"],
];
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

/** Khối biểu mẫu có số thứ tự (1, 2, 3…) theo bố cục phiếu khám. */
export function Section({
  num,
  title,
  description,
  children,
  action,
}: {
  num?: number;
  title: ReactNode;
  description?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <fieldset className="space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <legend className="flex items-center gap-2.5 text-lg font-semibold">
            {num ? (
              <span className="flex size-6 items-center justify-center rounded-full bg-primary-soft text-caption font-bold text-primary" aria-hidden>
                {num}
              </span>
            ) : null}
            {title}
          </legend>
          {description ? <p className={cn("text-sm text-muted-foreground", num && "pl-[34px]")}>{description}</p> : null}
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
  const loincErr = code && !isValidLoincCode(code) ? "Mã LOINC sai định dạng hoặc sai chữ số kiểm tra (vd: 14771-0)" : null;
  const set = (patch: Partial<ObservationRow>) => onChange({ ...row, ...patch });
  // Đánh giá Cao/Thấp tự tính từ trị số tham chiếu — chỉ ghi đè khi bác sĩ chưa tự chọn khác.
  const setMeasured = (patch: Partial<Pick<ObservationRow, "value" | "range">>) => {
    const next = { ...row, ...patch };
    const before = row.kind === "quantity" ? autoInterpretation(row.value, row.range) : "";
    const after = next.kind === "quantity" ? autoInterpretation(next.value, next.range) : "";
    const untouched = row.interpretation === "" || row.interpretation === before;
    onChange(untouched ? { ...next, interpretation: after } : next);
  };
  const flagged = row.interpretation && row.interpretation !== "Normal";
  return (
    <div className="rounded-xl border bg-[#F8FAFC] p-3 sm:p-4">
      <div className="grid gap-3 md:grid-cols-[150px_minmax(0,1fr)_150px_auto]">
        <Field label="Mã LOINC" htmlFor={`${id}-loinc`} error={loincErr} required>
          <Input
            id={`${id}-loinc`}
            list={`${id}-loinc-list`}
            value={row.loinc}
            placeholder="vd: 14771-0"
            autoComplete="off"
            className="bg-card"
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
          <Input id={`${id}-name`} value={row.name} onChange={(e) => set({ name: e.target.value })} placeholder="vd: Glucose lúc đói" className="bg-card" />
        </Field>
        <Field label="Loại kết quả" htmlFor={`${id}-kind`}>
          <Select value={row.kind} onValueChange={(v) => set({ kind: v as ObservationRow["kind"] })}>
            <SelectTrigger id={`${id}-kind`} className="w-full bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="quantity">Định lượng</SelectItem>
              <SelectItem value="text">Định tính</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <div className="flex items-end justify-end md:pb-0.5">
          <Button type="button" variant="ghost" size="icon" onClick={onRemove} aria-label={`Xóa chỉ số ${index + 1}`}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)_170px]">
        <Field label="Giá trị" htmlFor={`${id}-value`} required>
          <Input
            id={`${id}-value`}
            inputMode={row.kind === "quantity" ? "decimal" : "text"}
            value={row.value}
            onChange={(e) => setMeasured({ value: e.target.value })}
            placeholder={row.kind === "quantity" ? "vd: 6.8" : "vd: Âm tính"}
            className={cn("bg-card tabular-nums", flagged && "border-[#FDBA74]")}
          />
        </Field>
        {row.kind === "quantity" ? (
          <Field label="Đơn vị" htmlFor={`${id}-unit`} required>
            <Input id={`${id}-unit`} value={row.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="mmol/L" className="bg-card" />
          </Field>
        ) : (
          <div className="hidden lg:block" />
        )}
        <Field label="Trị số tham chiếu" htmlFor={`${id}-range`}>
          <Input id={`${id}-range`} value={row.range} onChange={(e) => setMeasured({ range: e.target.value })} placeholder="vd: 3.9 - 6.4" className="bg-card" />
        </Field>
        <Field label="Đánh giá" htmlFor={`${id}-interp`}>
          <Select value={row.interpretation || "none"} onValueChange={(v) => set({ interpretation: v === "none" ? "" : (v as ObservationRow["interpretation"]) })}>
            <SelectTrigger id={`${id}-interp`} className={cn("w-full bg-card", flagged && "border-[#FDBA74] text-[#9A3412]")}>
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

const TITLE_OF: Record<string, { section: string; placeholder: string }> = {
  LAB_RESULT: { section: "Kết quả xét nghiệm", placeholder: "vd: Xét nghiệm sinh hóa máu" },
  IMAGING: { section: "Chẩn đoán hình ảnh", placeholder: "vd: X-quang ngực thẳng" },
  GENERAL_EXAM: { section: "Thông tin khám", placeholder: "vd: Khám nội tổng quát" },
};

function ReportFields({ category, value, onChange, startAt }: { category: FormCategory; value: ReportForm; onChange: (v: ReportForm) => void; startAt: number }) {
  const id = useId();
  const set = (patch: Partial<ReportForm>) => onChange({ ...value, ...patch });
  const obs = value.observations;
  const lab = category === "LAB_RESULT";
  const t = TITLE_OF[category] ?? TITLE_OF.GENERAL_EXAM!;

  const observations = (
    <>
      {obs.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có chỉ số nào{lab ? ". Phiếu xét nghiệm nên có ít nhất 1 chỉ số." : "."}</p>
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {category === "GENERAL_EXAM" ? (
            <Button
              type="button"
              variant="outline"
              className="rounded-xl"
              disabled={vitalSignRows(obs).length === 0}
              onClick={() => set({ observations: [...obs, ...vitalSignRows(obs)] })}
            >
              <HeartPulse aria-hidden /> Thêm dấu hiệu sinh tồn
            </Button>
          ) : null}
          <Button type="button" variant="outline" className="rounded-xl" onClick={() => set({ observations: [...obs, emptyObservation()] })}>
            <Plus aria-hidden /> Thêm chỉ số
          </Button>
        </div>
        <p className="text-caption text-muted-foreground">Đánh giá Cao/Thấp được tính tự động từ trị số tham chiếu. Bác sĩ vẫn sửa được.</p>
      </div>
    </>
  );

  return (
    <div className="space-y-5">
      <Section num={startAt} title={t.section}>
        <Field label="Tên báo cáo / dịch vụ" htmlFor={`${id}-title`} required>
          <Input id={`${id}-title`} value={value.title} onChange={(e) => set({ title: e.target.value })} placeholder={t.placeholder} />
        </Field>
        {lab ? observations : null}
      </Section>
      <Section num={startAt + 1} title="Chẩn đoán & kết luận">
        <IcdInput idPrefix={id} code={value.icdCode} display={value.icdDisplay} onChange={(icdCode, icdDisplay) => set({ icdCode, icdDisplay })} />
        <Field label="Kết luận" htmlFor={`${id}-conclusion`}>
          <Textarea id={`${id}-conclusion`} rows={3} value={value.conclusion} onChange={(e) => set({ conclusion: e.target.value })} />
        </Field>
        <Field label="Lời dặn" htmlFor={`${id}-advice`} hint="Bệnh nhân đọc mục này trên điện thoại, nên viết lời thường.">
          <Textarea
            id={`${id}-advice`}
            rows={3}
            value={value.advice}
            onChange={(e) => set({ advice: e.target.value })}
            placeholder="vd: Hạn chế đồ ngọt, đi bộ 30 phút mỗi ngày. Tái khám sau 3 tháng."
          />
        </Field>
      </Section>
      {lab ? null : (
        <Section num={startAt + 2} title={<>Chỉ số đo <span className="text-sm font-normal text-muted-foreground">(không bắt buộc)</span></>}>
          {observations}
        </Section>
      )}
    </div>
  );
}

function PrescriptionFields({ value, onChange, startAt }: { value: PrescriptionForm; onChange: (v: PrescriptionForm) => void; startAt: number }) {
  const id = useId();
  const set = (patch: Partial<PrescriptionForm>) => onChange({ ...value, ...patch });
  const daysErr = value.durationDays.trim() && !/^[1-9][0-9]{0,3}$/.test(value.durationDays.trim()) ? "Số ngày phải là số nguyên dương" : null;
  return (
    <Section num={startAt} title="Đơn thuốc" description="Mỗi hồ sơ một thuốc. Kê nhiều thuốc thì tạo nhiều hồ sơ.">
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
      <Field label="Lời dặn" htmlFor={`${id}-note`} hint="Bệnh nhân đọc mục này trên điện thoại, nên viết lời thường.">
        <Textarea id={`${id}-note`} rows={3} value={value.note} onChange={(e) => set({ note: e.target.value })} placeholder="vd: Uống sau ăn. Báo bác sĩ nếu chóng mặt." />
      </Field>
    </Section>
  );
}

function ImmunizationFields({ value, onChange, startAt }: { value: ImmunizationForm; onChange: (v: ImmunizationForm) => void; startAt: number }) {
  const id = useId();
  const set = (patch: Partial<ImmunizationForm>) => onChange({ ...value, ...patch });
  const intErr = (s: string) => (s.trim() && !/^[1-9][0-9]?$/.test(s.trim()) ? "Nhập số nguyên từ 1 đến 99" : null);
  const doseErr =
    intErr(value.doseNumber) ??
    (value.seriesDoses.trim() && !intErr(value.seriesDoses) && Number(value.doseNumber) > Number(value.seriesDoses)
      ? "Mũi tiêm không được lớn hơn tổng số mũi"
      : null);
  return (
    <Section num={startAt} title="Tiêm chủng" description="Mỗi hồ sơ ghi một mũi tiêm. Bệnh nhân xem được trong sổ tiêm chủng trên điện thoại.">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Tên vắc xin" htmlFor={`${id}-vac`} required hint="Gõ tên thương mại, hàm lượng nếu có.">
          <Input
            id={`${id}-vac`}
            list={`${id}-vac-list`}
            value={value.vaccine}
            onChange={(e) => {
              const vaccine = e.target.value;
              const known = VACCINE_SUGGESTIONS.find(([v]) => v === vaccine);
              set(known && !value.targetDisease.trim() ? { vaccine, targetDisease: known[1] } : { vaccine });
            }}
            placeholder="vd: Vắc xin viêm gan B (Engerix-B 20mcg)"
          />
          <datalist id={`${id}-vac-list`}>
            {VACCINE_SUGGESTIONS.map(([v]) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </Field>
        <Field label="Phòng bệnh" htmlFor={`${id}-dis`}>
          <Input id={`${id}-dis`} value={value.targetDisease} onChange={(e) => set({ targetDisease: e.target.value })} placeholder="vd: Viêm gan B" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Mũi thứ" htmlFor={`${id}-dose`} required error={doseErr}>
            <Input id={`${id}-dose`} inputMode="numeric" value={value.doseNumber} onChange={(e) => set({ doseNumber: e.target.value })} placeholder="1" />
          </Field>
          <Field label="Tổng số mũi" htmlFor={`${id}-series`} error={intErr(value.seriesDoses)}>
            <Input id={`${id}-series`} inputMode="numeric" value={value.seriesDoses} onChange={(e) => set({ seriesDoses: e.target.value })} placeholder="vd: 3" />
          </Field>
        </div>
        <Field label="Ngày tiêm" htmlFor={`${id}-date`} required>
          <Input id={`${id}-date`} type="date" value={value.date} max={localDate(new Date())} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label="Số lô vắc xin" htmlFor={`${id}-lot`}>
          <Input id={`${id}-lot`} value={value.lotNumber} onChange={(e) => set({ lotNumber: e.target.value })} placeholder="In trên vỏ lọ vắc xin" />
        </Field>
      </div>
      <Field label="Lời dặn" htmlFor={`${id}-note`} hint="Bệnh nhân đọc mục này trên điện thoại, nên viết lời thường.">
        <Textarea
          id={`${id}-note`}
          rows={3}
          value={value.note}
          onChange={(e) => set({ note: e.target.value })}
          placeholder="vd: Theo dõi 30 phút sau tiêm. Hẹn mũi tiếp theo sau 1 tháng."
        />
      </Field>
    </Section>
  );
}

/**
 * Danh sách trống trong Gói sinh tồn: bắt buộc chọn "không có" hay "chưa rõ" (chuẩn IPS) — với bác sĩ cấp cứu,
 * "không dị ứng" và "chưa hỏi về dị ứng" khác hẳn nhau.
 */
function EmptyReasonPicker({
  list,
  value,
  onChange,
  none,
}: {
  list: keyof EmergencyForm["emptyReasons"];
  value: EmergencyForm;
  onChange: (v: EmergencyForm) => void;
  none: string;
}) {
  const id = useId();
  const current = value.emptyReasons[list];
  const options = [
    { v: "NONE_KNOWN", label: none, hint: "Đã hỏi bệnh nhân hoặc người nhà" },
    { v: "UNKNOWN", label: "Chưa rõ", hint: "Chưa hỏi được, bác sĩ cấp cứu cần lưu ý" },
  ] as const;
  return (
    <RadioGroup
      value={current || ""}
      onValueChange={(v) => onChange({ ...value, emptyReasons: { ...value.emptyReasons, [list]: v as "NONE_KNOWN" | "UNKNOWN" } })}
      className={cn("gap-2 rounded-lg p-1 sm:grid-cols-2", !current && "ring-1 ring-[#FDBA74]")}
      aria-label="Khi để trống"
    >
      {options.map((o) => (
        <label key={o.v} htmlFor={`${id}-${o.v}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border bg-card p-3">
          <RadioGroupItem id={`${id}-${o.v}`} value={o.v} className="mt-0.5" />
          <span>
            <span className="block text-base font-medium">{o.label}</span>
            <span className="block text-sm text-muted-foreground">{o.hint}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

function EmergencyFields({ value, onChange, startAt }: { value: EmergencyForm; onChange: (v: EmergencyForm) => void; startAt: number }) {
  const id = useId();
  const set = (patch: Partial<EmergencyForm>) => onChange({ ...value, ...patch });
  const phone = value.contactPhone.replace(/[\s.]/g, "");
  const phoneErr = phone && !VN_PHONE_REGEX.test(phone) ? "Số điện thoại di động Việt Nam không hợp lệ" : null;
  const updateAllergy = (k: string, patch: Partial<AllergyRow>) => set({ allergies: value.allergies.map((a) => (a.key === k ? { ...a, ...patch } : a)) });

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-base text-[#78350F]">
        Thông tin cấp cứu chỉ gồm nhóm máu, dị ứng, bệnh nền, thuốc đang dùng và người liên hệ. Bác sĩ cấp cứu chỉ mở khi bệnh nhân không tự cho phép
        được, và mỗi lần mở đều được xác nhận, hậu kiểm. Không ghi chẩn đoán hay ghi chú nhạy cảm khác.
      </div>
      <Section num={startAt} title="Nhóm máu">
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
        num={startAt + 1}
        title="Dị ứng"
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ allergies: [...value.allergies, { key: rowKey(), substance: "", criticality: "high", reaction: "" }] })}>
            <Plus aria-hidden /> Thêm dị ứng
          </Button>
        }
      >
        {value.allergies.length === 0 ? <EmptyReasonPicker list="allergies" value={value} onChange={onChange} none="Không có dị ứng đã biết" /> : null}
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
        num={startAt + 2}
        title="Bệnh nền (ICD-10)"
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ conditions: [...value.conditions, { key: rowKey(), code: "", display: "" }] })}>
            <Plus aria-hidden /> Thêm bệnh nền
          </Button>
        }
      >
        {value.conditions.length === 0 ? <EmptyReasonPicker list="chronicConditions" value={value} onChange={onChange} none="Không có bệnh nền" /> : null}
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
        num={startAt + 3}
        title="Thuốc đang dùng"
        action={
          <Button type="button" variant="soft" size="sm" onClick={() => set({ medications: [...value.medications, { key: rowKey(), medication: "", dosage: "" }] })}>
            <Plus aria-hidden /> Thêm thuốc
          </Button>
        }
      >
        {value.medications.length === 0 ? <EmptyReasonPicker list="activeMedications" value={value} onChange={onChange} none="Không dùng thuốc thường xuyên" /> : null}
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

      <Section num={startAt + 4} title="Người liên hệ khẩn cấp">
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

/** Số khối biểu mẫu mỗi loại hồ sơ chiếm (để đánh số các khối phía sau, ví dụ Tệp đính kèm). */
export function formSectionCount(category: FormCategory): number {
  if (category === "PRESCRIPTION" || category === "IMMUNIZATION") return 1;
  if (category === "EMERGENCY_SUMMARY") return 5;
  if (category === "LAB_RESULT") return 2;
  return 3;
}

/** Biểu mẫu nhập hồ sơ chuẩn HL7 FHIR R4 theo loại (DiagnosticReport / MedicationRequest / Immunization / Bundle Thông tin cấp cứu). */
export function FhirRecordForm({
  category,
  value,
  onChange,
  startAt = 1,
}: {
  category: FormCategory;
  value: RecordFormState;
  onChange: (v: RecordFormState) => void;
  /** Số thứ tự của khối đầu tiên. */
  startAt?: number;
}) {
  if (category === "PRESCRIPTION")
    return <PrescriptionFields startAt={startAt} value={value.prescription} onChange={(prescription) => onChange({ ...value, prescription })} />;
  if (category === "IMMUNIZATION")
    return <ImmunizationFields startAt={startAt} value={value.immunization} onChange={(immunization) => onChange({ ...value, immunization })} />;
  if (category === "EMERGENCY_SUMMARY")
    return <EmergencyFields startAt={startAt} value={value.emergency} onChange={(emergency) => onChange({ ...value, emergency })} />;
  return <ReportFields startAt={startAt} category={category} value={value.report} onChange={(report) => onChange({ ...value, report })} />;
}
