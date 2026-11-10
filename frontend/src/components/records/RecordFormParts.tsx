"use client";

import { Lock, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ATTACHMENT_ACCEPT, attachmentError } from "@/lib/recordSubmit";

export function IssueList({ issues }: { issues: string[] }) {
  if (!issues.length) return null;
  return (
    <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive-soft/60 p-4">
      <p className="font-semibold text-destructive">Hồ sơ chưa đúng chuẩn HL7 FHIR R4:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px]">
        {issues.map((i) => (
          <li key={i} className="break-anywhere">
            {i}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AttachmentField({ file, onChange }: { file: File | null; onChange: (f: File | null) => void }) {
  const err = attachmentError(file);
  return (
    <div className="space-y-2">
      <Label htmlFor="attachment" className="flex items-center gap-2">
        <Paperclip className="size-4" aria-hidden /> Tệp đính kèm (ảnh hoặc PDF, tối đa 8 MB)
      </Label>
      {file ? (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-[15px]">
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="tabular text-sm text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Bỏ tệp đính kèm" onClick={() => onChange(null)}>
            <X aria-hidden />
          </Button>
        </div>
      ) : (
        <Input id="attachment" type="file" accept={ATTACHMENT_ACCEPT} onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
      )}
      {err ? (
        <p role="alert" className="text-sm text-destructive">
          {err}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-3.5" aria-hidden /> Tệp được mã hóa trên máy bạn trước khi tải lên.
        </p>
      )}
    </div>
  );
}
