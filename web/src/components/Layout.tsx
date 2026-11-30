import { Link, Outlet } from "react-router";
import type { Me } from "../api";

export function Layout({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 print:bg-white">
      <header className="sticky top-0 z-10 print:hidden border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link to="/" className="text-xl font-bold text-blue-900">CompoAI</Link>
          <div className="flex items-center gap-3 text-sm">
            {me.role === "superadmin" && (
              <Link to="/admin" className="rounded-lg px-3 py-1.5 font-medium text-blue-900 hover:bg-slate-100">
                Admin
              </Link>
            )}
            <span className="hidden text-slate-600 sm:inline">{me.username}</span>
            <button
              onClick={onLogout}
              className="rounded-lg px-3 py-1.5 font-medium text-blue-900 ring-1 ring-slate-300 hover:bg-slate-100"
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8 print:max-w-none print:p-0">
        <Outlet />
      </main>
    </div>
  );
}
