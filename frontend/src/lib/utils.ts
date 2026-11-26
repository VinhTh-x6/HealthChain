import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * Báo cho tailwind-merge biết các bậc chữ riêng (`globals.css`) là CỠ CHỮ — nếu không, `text-stat` bị coi là
 * màu chữ và bị `text-foreground` đè mất.
 */
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["caption", "title", "stat"] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
