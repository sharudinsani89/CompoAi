import { useState, type FormEvent } from "react";
import { api } from "../api";
import { LogoMark, Wordmark } from "../components/Brand";

export function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username, password);
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-slate-50 px-4">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_50%_-10%,var(--color-brand-100),transparent)]" />
      <form onSubmit={submit} className="card relative w-full max-w-sm p-8">
        <div className="flex items-center gap-2.5">
          <LogoMark size={36} />
          <Wordmark className="text-2xl" />
        </div>
        <p className="mt-3 text-slate-600">Sign in to mark your pupils' compositions.</p>

        <label className="label mt-6" htmlFor="username">Username</label>
        <input
          id="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="input mt-1.5"
        />

        <label className="label mt-4" htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="input mt-1.5"
        />

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className="btn btn-primary mt-6 w-full py-3 text-base">
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
