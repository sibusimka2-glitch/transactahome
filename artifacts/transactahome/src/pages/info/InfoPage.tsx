import type { ReactNode } from "react"

/** Shared shell for public info pages (guides, legal, FAQ, contact). */
export function InfoPage({
  title,
  subtitle,
  children,
  wide = false,
}: {
  title: string
  subtitle?: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className={`container py-10 md:py-14 ${wide ? "max-w-5xl" : "max-w-3xl"}`}>
      <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-3 text-lg text-muted-foreground">{subtitle}</p>}
      <div className="mt-8 space-y-8">{children}</div>
    </div>
  )
}

export function InfoSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-semibold mb-3">{title}</h2>
      <div className="space-y-3 text-[15px] leading-relaxed text-muted-foreground [&_strong]:text-foreground">
        {children}
      </div>
    </section>
  )
}
