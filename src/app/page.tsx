export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-12">
      <div className="border border-border-erp bg-surface p-8">
        <p className="font-mono text-xs uppercase tracking-wider text-accent">
          SRS v1.0.0 | Phase 0 Scaffold
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          Optical Shop Inventory &amp; Non-GST POS
        </h1>
        <p className="mt-3 text-sm text-ink/80">
          Baseline project scaffold, strict TypeScript configuration, Google Sheets data-access
          module, and setup script are initialized. Authentication, inventory modules, dashboard,
          billing, and dispatch follow in Phases 1 through 5.
        </p>
      </div>
    </main>
  );
}
