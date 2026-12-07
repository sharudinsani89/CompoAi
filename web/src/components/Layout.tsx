import { FolderOpen, LogOut, Plus, ShieldCheck } from "lucide-react";
import { Link, NavLink, Outlet } from "react-router";
import type { Me } from "../api";
import { LogoMark, Wordmark } from "./Brand";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors ${
    isActive ? "bg-brand-50 text-brand-800 ring-1 ring-brand-100" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
  }`;

export function Layout({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <div className="min-h-dvh print:bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-[var(--color-line)] bg-white print:hidden">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <Link to="/" className="flex items-center gap-2.5 rounded-lg pr-2" aria-label="MarkingPod home">
            <LogoMark />
            <Wordmark className="text-lg" />
          </Link>
          <nav className="ml-2 hidden items-center gap-1 sm:flex" aria-label="Main">
            <NavLink to="/" end className={navClass}>
              <FolderOpen className="h-4 w-4" aria-hidden />
              Projects
            </NavLink>
            {me.role === "superadmin" && (
              <NavLink to="/admin" className={navClass}>
                <ShieldCheck className="h-4 w-4" aria-hidden />
                Admin
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/new" className="btn btn-primary btn-sm hidden sm:inline-flex">
              <Plus className="h-4 w-4" aria-hidden />
              New marking
            </Link>
            <Link to="/new" className="btn btn-primary btn-sm sm:hidden" aria-label="New marking">
              <Plus className="h-4 w-4" aria-hidden />
              New
            </Link>
            {me.role === "superadmin" && (
              <NavLink to="/admin" className={(s) => `${navClass(s)} sm:hidden`} aria-label="Admin">
                <ShieldCheck className="h-4 w-4" aria-hidden />
              </NavLink>
            )}
            <span className="hidden items-center gap-2 rounded-full bg-slate-100 py-1 pl-1 pr-3 text-sm text-slate-700 md:inline-flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-800 text-xs font-semibold text-white" aria-hidden>
                {me.username[0]?.toUpperCase()}
              </span>
              {me.username}
            </span>
            <button onClick={onLogout} className="btn btn-ghost btn-sm" aria-label="Log out">
              <LogOut className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Log out</span>
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6 sm:py-10 print:max-w-none print:p-0">
        <Outlet />
      </main>
    </div>
  );
}
