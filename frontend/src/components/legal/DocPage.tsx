import type { ReactNode } from "react";
import { AuthShell } from "@/components/layout/AuthShell";

/** Khung trang văn bản công khai (Trợ giúp, Quyền riêng tư, Điều khoản): một cột dễ đọc, căn từ trên xuống. */
export function DocPage({ title, intro, updated, children }: { title: string; intro?: ReactNode; updated?: string; current?: string; children: ReactNode }) {
  return (
    <AuthShell doc>
      <article>
        <h1 className="text-title font-semibold text-balance">{title}</h1>
        {updated ? <p className="mt-1 text-sm text-muted-foreground">Cập nhật ngày {updated}</p> : null}
        {intro ? <p className="mt-4 text-base leading-relaxed text-pretty text-muted-foreground">{intro}</p> : null}
        <div className="mt-8 space-y-10">{children}</div>
      </article>
    </AuthShell>
  );
}

export function DocSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-base leading-relaxed text-pretty">{children}</div>
    </section>
  );
}

export function DocList({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">{children}</ul>;
}

/** Một câu hỏi thường gặp — bấm để mở câu trả lời. */
export function Faq({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="group border-b last:border-b-0">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-3 font-medium hover:text-primary [&::-webkit-details-marker]:hidden">
        {q}
        <span aria-hidden className="shrink-0 text-xl leading-none text-muted-foreground transition-transform duration-150 group-open:rotate-45">
          +
        </span>
      </summary>
      <div className="space-y-2 pb-4 leading-relaxed text-pretty text-muted-foreground">{children}</div>
    </details>
  );
}

export function FaqGroup({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      <div className="mt-2 rounded-2xl border bg-card px-5">{children}</div>
    </section>
  );
}

export const docLink = "font-medium text-primary hover:underline";
