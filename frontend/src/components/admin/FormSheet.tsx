"use client";

import type { FormEvent, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

/** Ngăn kéo (Drawer) bên phải chứa biểu mẫu tạo mới — desktop-first, vẫn dùng tốt trên mobile. */
export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  busy,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(o) => (!busy ? onOpenChange(o) : undefined)}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-lg">
        <form
          className="flex h-full flex-col"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <div className="border-b px-5 py-4 pr-14">
            <SheetTitle className="text-lg">{title}</SheetTitle>
            {description ? <SheetDescription className="mt-1">{description}</SheetDescription> : null}
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">{children}</div>
          <div className="flex gap-2 border-t px-5 py-4">
            <Button type="button" variant="outline" className="flex-1" onClick={() => onOpenChange(false)} disabled={busy}>
              Hủy
            </Button>
            <Button type="submit" className="flex-1" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {submitLabel}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

export function TextField({
  id,
  label,
  value,
  onChange,
  type = "text",
  required,
  hint,
  error,
  placeholder,
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  placeholder?: string;
  autoComplete?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={!!error}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
