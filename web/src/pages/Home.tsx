import type { Me } from "../api";

export function Home({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
        <span className="text-xl font-bold text-blue-900">CompoAI</span>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-slate-600">{me.username}</span>
          <button onClick={onLogout} className="rounded-lg px-3 py-1.5 font-medium text-blue-900 ring-1 ring-slate-300 hover:bg-slate-100">
            Log out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-2xl font-semibold">Projects</h1>
        <p className="mt-2 text-slate-600">Your projects will appear here (coming in the next phase).</p>
        <p className="mt-6 text-sm">
          Anthropic key:{" "}
          <span className={me.anthropicKeyConfigured ? "font-medium text-green-700" : "font-medium text-amber-700"}>
            {me.anthropicKeyConfigured ? "Configured" : "Not set yet"}
          </span>
        </p>
      </main>
    </div>
  );
}
