import { useEffect, useState } from "react";

type Health = { ok: boolean; anthropicKeyConfigured: boolean };

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setError(true));
  }, []);

  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-16 text-slate-900">
      <div className="mx-auto max-w-md rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-3xl font-bold text-blue-900">CompoAI</h1>
        <p className="mt-2 text-slate-600">Composition marking for teachers. Setup is complete.</p>
        <dl className="mt-6 space-y-2 text-sm">
          <Row label="API" value={error ? "Unreachable" : health ? "Online" : "Checking…"} good={!!health?.ok} />
          <Row
            label="Anthropic key"
            value={health ? (health.anthropicKeyConfigured ? "Configured" : "Not set yet") : "…"}
            good={!!health?.anthropicKeyConfigured}
          />
        </dl>
      </div>
    </main>
  );
}

function Row({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <div className="flex justify-between">
      <dt className="text-slate-500">{label}</dt>
      <dd className={good ? "font-medium text-green-700" : "font-medium text-amber-700"}>{value}</dd>
    </div>
  );
}
