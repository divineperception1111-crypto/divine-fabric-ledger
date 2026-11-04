import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function PopCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-3xl border-[3px] border-foreground bg-card shadow-pop", className)}>
      {children}
    </div>
  );
}

const BTN_VARIANTS: Record<string, string> = {
  primary: "bg-primary text-primary-foreground",
  sun: "bg-sun",
  mint: "bg-mint",
  sky: "bg-sky",
  lav: "bg-secondary",
  ghost: "bg-card",
  danger: "bg-destructive text-destructive-foreground",
};

export function PopButton({
  variant = "primary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BTN_VARIANTS | string }) {
  return (
    <button
      {...props}
      className={cn(
        "rounded-xl border-[3px] border-foreground px-4 py-2 font-display text-sm font-bold shadow-pop-sm press disabled:cursor-not-allowed disabled:opacity-60",
        BTN_VARIANTS[variant] ?? BTN_VARIANTS["ghost"],
        className,
      )}
    />
  );
}

export function PopInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        "w-full rounded-xl border-[3px] border-foreground bg-card px-3 py-2 text-sm font-semibold shadow-pop-sm outline-none focus:bg-sun/40",
        className,
      )}
    />
  );
}

export function PopTextarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        "w-full rounded-xl border-[3px] border-foreground bg-card px-3 py-2 text-sm font-semibold shadow-pop-sm outline-none focus:bg-sun/40",
        className,
      )}
    />
  );
}

export function PopSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        "w-full rounded-xl border-[3px] border-foreground bg-card px-3 py-2 text-sm font-semibold shadow-pop-sm outline-none focus:bg-sun/40",
        className,
      )}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1">
      <span className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border-2 border-foreground px-2.5 py-0.5 text-xs font-extrabold",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm font-semibold text-muted-foreground">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
