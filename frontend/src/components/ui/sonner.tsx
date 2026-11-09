"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-center"
      richColors
      closeButton
      toastOptions={{ classNames: { toast: "font-sans text-[15px] rounded-xl", title: "font-semibold" } }}
      {...props}
    />
  );
}

export { Toaster };
