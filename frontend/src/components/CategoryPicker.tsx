"use client";

import type { LucideIcon } from "lucide-react";
import { FlaskConical, HeartPulse, Pill, ScanLine, Stethoscope, Syringe } from "lucide-react";
import { CATEGORY_KEYS, Category, type CategoryKey } from "@healthchain/shared/constants";
import { Checkbox } from "@/components/ui/checkbox";
import { categoryLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export const CATEGORY_ICONS: Record<CategoryKey, LucideIcon> = {
  EMERGENCY_SUMMARY: HeartPulse,
  LAB_RESULT: FlaskConical,
  IMAGING: ScanLine,
  PRESCRIPTION: Pill,
  IMMUNIZATION: Syringe,
  GENERAL_EXAM: Stethoscope,
};

/** Chọn nhiều danh mục chia sẻ (bitmask) — ô chọn lớn ≥ 44px cho mobile. */
export function CategoryPicker({
  value,
  onChange,
  counts,
  disabledKeys = [],
}: {
  value: number;
  onChange: (mask: number) => void;
  counts?: Partial<Record<CategoryKey, number>>;
  disabledKeys?: CategoryKey[];
}) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="sr-only">Chọn danh mục hồ sơ</legend>
      {CATEGORY_KEYS.map((key) => {
        const bit = Category[key];
        const checked = (value & bit) !== 0;
        const disabled = disabledKeys.includes(key);
        const Icon = CATEGORY_ICONS[key];
        const id = `cat-${key}`;
        return (
          <label
            key={key}
            htmlFor={id}
            className={cn(
              "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-card px-4 py-3 transition-colors",
              checked ? "border-primary bg-accent" : "hover:bg-muted",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(c) => onChange(c === true ? value | bit : value & ~bit)} />
            <Icon className={cn("size-5 shrink-0", key === "EMERGENCY_SUMMARY" ? "text-destructive" : "text-primary")} aria-hidden />
            <span className="flex-1 font-medium">{categoryLabel(key)}</span>
            {counts?.[key] !== undefined ? <span className="tabular text-sm text-muted-foreground">{counts[key]} hồ sơ</span> : null}
          </label>
        );
      })}
    </fieldset>
  );
}
