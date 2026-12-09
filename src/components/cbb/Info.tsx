import type { ReactNode } from "react";

/**
 * The ⓘ pattern on the Best plays tab: the at-a-glance line shows, the detail opens under it on a tap. Native
 * <details>, so it works without JavaScript and in server components. The whole line is the tap target (big
 * enough for a thumb), and the ⓘ fills in while it's open.
 */
export function InfoIcon() {
  return (
    <span
      aria-hidden
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-muted-foreground/50 font-serif text-[11px] font-bold italic leading-none text-muted-foreground transition-colors group-open:border-foreground group-open:bg-foreground group-open:text-background"
    >
      i
    </span>
  );
}

export function Info({ summary, children, className = "", label = "Details" }: { summary: ReactNode; children: ReactNode; className?: string; label?: string }) {
  return (
    <details className={`group ${className}`}>
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">{summary}</div>
        <span className="sr-only">{label}</span>
        <InfoIcon />
      </summary>
      <div className="mt-1.5 text-[11px] text-muted-foreground">{children}</div>
    </details>
  );
}
