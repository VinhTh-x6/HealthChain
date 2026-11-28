"use client";

import { useState } from "react";
import { Lock, Paperclip, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ATTACHMENT_ACCEPT, attachmentError } from "@/lib/recordSubmit";
import { cn } from "@/lib/utils";

export function IssueList({ issues }: { issues: string[] }) {
  if (!issues.length) return null;
  return (
    <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive-soft/60 p-4">
      <p className="font-semibold text-destructive">Hồ sơ còn thiếu hoặc sai thông tin:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-base">
        {issues.map((i) => (
          <li key={i} className="break-anywhere">
            {i}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ô đính kèm: kéo thả hoặc chọn tệp. Tệp được mã hóa trên máy trước khi tải lên. */
export function AttachmentField({ file, onChange }: { file: File | null; onChange: (f: File | null) => void }) {
  const err = attachmentError(file);
  const [over, setOver] = useState(false);
  return (
    <div className="space-y-2">
      {file ? (
        <div className="flex items-center gap-3 rounded-xl border bg-[#F8FAFC] px-3.5 py-2.5 text-base">
          <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="tabular text-sm text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Bỏ tệp đính kèm" onClick={() => onChange(null)}>
            <X aria-hidden />
          </Button>
        </div>
      ) : (
        <label
          htmlFor="attachment"
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onChange(f);
          }}
          className={cn(
            "flex min-h-[88px] cursor-pointer items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 text-center text-sm text-muted-foreground transition-colors focus-within:border-primary",
            over ? "border-primary bg-primary-soft/40" : "border-border hover:border-primary/40",
          )}
        >
          <Upload className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
          <span>
            Kéo thả tệp PDF hoặc ảnh vào đây, hoặc <span className="font-semibold text-primary">chọn tệp</span>. Tối đa 8 MB.
          </span>
          <Input id="attachment" type="file" accept={ATTACHMENT_ACCEPT} className="sr-only" onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
        </label>
      )}
      {err ? (
        <p role="alert" className="text-sm text-destructive">
          {err}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <Lock className="size-3.5" aria-hidden /> Tệp được mã hóa trên máy bạn trước khi tải lên.
        </p>
      )}
    </div>
  );
}
