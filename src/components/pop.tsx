import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// Cards and buttons keep the chunky sticker look; form fields stay quiet so a long
// form doesn't turn into a wall of pills.

export function PopCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-2xl border-[3px] border-foreground bg-card shadow-pop", className)}>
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
        "rounded-lg border-[3px] border-foreground px-4 py-2 font-display text-sm font-bold shadow-pop-sm press disabled:cursor-not-allowed disabled:opacity-60",
        BTN_VARIANTS[variant] ?? BTN_VARIANTS["ghost"],
        className,
      )}
    />
  );
}

const FIELD =
  "w-full rounded-md border-2 border-foreground/20 bg-card px-3 py-2 text-sm font-semibold outline-none transition-colors placeholder:font-normal placeholder:text-muted-foreground/70 hover:border-foreground/40 focus:border-primary focus:ring-2 focus:ring-primary/20 read-only:bg-muted/60";

export function PopInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(FIELD, className)} />;
}

export function PopTextarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(FIELD, className)} />;
}

export function PopSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(FIELD, "cursor-pointer", className)} />;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="grid content-start gap-1">
      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-[11px] font-semibold text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** A small heading that splits a long form into groups. */
export function FormSection({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("border-t-2 border-dashed border-foreground/15 pt-4", className)}>
      <h3 className="mb-3 font-display text-sm font-extrabold text-foreground/80">{title}</h3>
      {children}
    </section>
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
