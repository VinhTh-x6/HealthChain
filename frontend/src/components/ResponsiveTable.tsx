import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  /** Ẩn trong chế độ thẻ (mobile) nếu đã thể hiện ở tiêu đề thẻ. */
  hideOnCard?: boolean;
}

/**
 * Bảng trên màn hình ≥ md; tự chuyển thành danh sách thẻ trên mobile — không bao giờ tràn ngang.
 */
export function ResponsiveTable<T>({
  rows,
  columns,
  rowKey,
  cardTitle,
  cardActions,
  actionsClassName = "w-44",
  caption,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  cardTitle: (row: T) => ReactNode;
  cardActions?: (row: T) => ReactNode;
  /** Độ rộng cột thao tác trên bảng (bảng `table-fixed` nên nút dài phải được chừa đủ chỗ, không bị cắt). */
  actionsClassName?: string;
  caption?: string;
}) {
  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border bg-card shadow-sm md:block">
        <table className="w-full table-fixed text-left text-base">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead className="bg-muted/60 text-sm text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn("px-4 py-3 font-semibold", c.className)}>
                  {c.header}
                </th>
              ))}
              {cardActions ? (
                <th scope="col" className={cn("px-4 py-3 text-right font-semibold", actionsClassName)}>
                  <span className="sr-only">Thao tác</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => (
              <tr key={rowKey(row)} className="transition-colors hover:bg-accent/50">
                {columns.map((c) => (
                  <td key={c.key} className={cn("break-anywhere px-4 py-3 align-middle", c.className)}>
                    {c.cell(row)}
                  </td>
                ))}
                {cardActions ? <td className="px-4 py-3 text-right">{cardActions(row)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 md:hidden" aria-label={caption}>
        {rows.map((row) => (
          <li key={rowKey(row)} className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="mb-2">{cardTitle(row)}</div>
            <dl className="space-y-1.5 text-base">
              {columns
                .filter((c) => !c.hideOnCard)
                .map((c) => (
                  <div key={c.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <dt className="text-sm text-muted-foreground">{c.header}</dt>
                    <dd className="break-anywhere min-w-0 text-right">{c.cell(row)}</dd>
                  </div>
                ))}
            </dl>
            {cardActions ? <div className="mt-3 flex flex-wrap justify-end gap-2 border-t pt-3">{cardActions(row)}</div> : null}
          </li>
        ))}
      </ul>
    </>
  );
}
