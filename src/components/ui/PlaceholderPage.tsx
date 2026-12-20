interface PlaceholderPageProps {
  title: string;
  phase: string;
  description: string;
  requirements: string;
}

export function PlaceholderPage({ title, phase, description, requirements }: PlaceholderPageProps) {
  return (
    <section className="max-w-3xl border border-border-erp bg-surface p-6">
      <p className="font-mono text-xs uppercase tracking-wider text-accent">
        {phase} | {requirements}
      </p>
      <h1 className="mt-1.5 text-xl font-semibold text-ink">{title}</h1>
      <p className="mt-2 text-sm text-ink/75">{description}</p>
    </section>
  );
}
