"use client";
import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export function Modal({
  open,
  onOpenChange,
  title,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm" />
        <Dialog.Content
          className={cn(
            // Centred with auto margins, not a translate: the entrance
            // animation ends on `transform: none`, which would cancel one.
            "fixed inset-0 z-50 m-auto h-fit max-h-[90vh] w-[92vw] max-w-lg overflow-y-auto",
            "rounded-xl border border-itv-border bg-itv-surface p-6 shadow-card focus:outline-none",
            "data-[state=open]:animate-rise",
            className
          )}
        >
          <Dialog.Title
            className={title ? "mb-4 font-display text-lg text-itv-text" : undefined}
          >
            {title ?? <span className="sr-only">Dialog</span>}
          </Dialog.Title>
          <Dialog.Close
            aria-label="Close"
            className="absolute right-4 top-4 text-itv-muted transition-colors hover:text-itv-text"
          >
            <X size={18} />
          </Dialog.Close>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
