"use client";

import { useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { toast } from "sonner";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface TechRow {
  label: string;
  value: ReactNode;
  /** Chuỗi để sao chép (hash, địa chỉ…). */
  copy?: string | null;
  ok?: boolean | null;
}

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Sao chép"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error("Không sao chép được.");
        }
      }}
    >
      {done ? <Check className="text-success" aria-hidden /> : <Copy aria-hidden />}
    </Button>
  );
}

/**
 * Mục mở rộng "Xem chi tiết kiểm chứng kỹ thuật" — nơi DUY NHẤT hiển thị TxHash, Merkle Proof, chữ ký số…
 * (nguyên tắc Zero Crypto Jargon ở giao diện chính).
 */
export function TechnicalDetails({
  rows,
  title = "Xem chi tiết kiểm chứng kỹ thuật",
  className,
  defaultOpen = false,
  children,
}: {
  rows: TechRow[];
  title?: string;
  className?: string;
  defaultOpen?: boolean;
  /** Nội dung thêm dưới bảng (vd mã QR kiểm chứng). */
  children?: ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className={cn("rounded-[14px] border border-dashed border-input bg-transparent data-[state=open]:border-solid data-[state=open]:bg-card", className)}>
      <CollapsibleTrigger className="group flex min-h-12 w-full items-center gap-2 rounded-[14px] px-4 py-3 text-left text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground">
        <span className="flex-1">{title}</span>
        <ChevronDown className="size-4 transition-transform duration-200 group-data-[state=open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0">
        <dl className="divide-y border-t">
          {rows.map((row) => (
            <div key={row.label} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[200px_1fr] sm:gap-4">
              <dt className="text-sm text-muted-foreground">{row.label}</dt>
              <dd className="flex min-w-0 items-start gap-1">
                <span
                  className={cn(
                    "break-anywhere min-w-0 flex-1 font-mono text-caption leading-relaxed",
                    row.ok === true && "text-success",
                    row.ok === false && "text-destructive",
                  )}
                >
                  {row.value ?? "—"}
                </span>
                {row.copy ? <CopyButton value={row.copy} /> : null}
              </dd>
            </div>
          ))}
        </dl>
        {children ? <div className="border-t p-4">{children}</div> : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
