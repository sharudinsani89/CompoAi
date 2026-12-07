import { LogOut, Plus, ShieldCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import type { Me } from "../api";
import { LogoMark, Wordmark } from "./Brand";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex min-h-10 items-center gap-1.5 rounded-[0.625rem] px-3 text-[0.9375rem] font-medium transition-colors ${
    isActive ? "text-brand-800" : "text-slate-600 hover:bg-[var(--color-fill)] hover:text-slate-900"
  }`;

/** The home tab is active on the class, project and report pages too. */
const inClasses = (path: string) => path === "/" || /^\/(classes|projects|scripts)\//.test(path);

/** App shell in iOS style: a translucent navigation bar, and a tab bar on phones. */
export function Layout({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { pathname } = useLocation();
  // The upload page has its own fixed Submit bar, so the tab bar steps aside there (like a pushed iOS screen).
  const showTabBar = pathname !== "/new";
  return (
    <div className="min-h-dvh print:bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <header className="bar sticky top-0 z-20 border-b border-[var(--color-line)] print:hidden">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 rounded-lg pr-2" aria-label="MarkingPod home">
            <LogoMark size={26} />
            <Wordmark className="text-[1.0625rem]" />
          </Link>
          <nav className="ml-3 hidden items-center gap-1 sm:flex" aria-label="Main">
            <NavLink to="/" className={() => navClass({ isActive: inClasses(pathname) })}>
              <Users className="h-4 w-4" aria-hidden />
              Classes
            </NavLink>
            {me.role === "superadmin" && (
              <NavLink to="/admin" className={navClass}>
                <ShieldCheck className="h-4 w-4" aria-hidden />
                Admin
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <Link to="/new" className="btn btn-primary btn-sm hidden sm:inline-flex">
              <Plus className="h-4 w-4" aria-hidden />
              New marking
            </Link>
            <span className="ml-1 hidden items-center gap-2 py-1 pr-1 text-sm text-slate-700 md:inline-flex">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-slate-400 to-slate-500 text-xs font-semibold text-white" aria-hidden>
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
      <main id="main" className={`mx-auto max-w-6xl px-4 pt-5 sm:pt-8 sm:pb-12 print:max-w-none print:p-0 ${showTabBar ? "pb-28" : "pb-8"}`}>
        <Outlet />
      </main>
      {showTabBar && (
        <nav
          className="bar fixed inset-x-0 bottom-0 z-20 flex border-t border-[var(--color-line)] pb-[env(safe-area-inset-bottom)] sm:hidden print:hidden"
          aria-label="Tabs"
        >
          <Tab to="/" active={inClasses(pathname)} icon={<Users className="h-6 w-6" aria-hidden />} label="Classes" />
          <Tab to="/new" active={false} icon={<Plus className="h-6 w-6" aria-hidden />} label="New marking" />
          {me.role === "superadmin" && (
            <Tab to="/admin" active={pathname === "/admin"} icon={<ShieldCheck className="h-6 w-6" aria-hidden />} label="Admin" />
          )}
        </nav>
      )}
    </div>
  );
}

function Tab({ to, active, icon, label }: { to: string; active: boolean; icon: ReactNode; label: string }) {
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-[3.25rem] flex-1 flex-col items-center justify-center gap-0.5 pt-1.5 text-[0.6875rem] font-medium ${
        active ? "text-brand-800" : "text-slate-500"
      }`}
    >
      {icon}
      {label}
    </Link>
  );
}

/** iOS-style back link ("‹ Classes") shown above a large title. */
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="-ml-1.5 inline-flex min-h-10 items-center gap-0.5 rounded-lg px-1.5 text-[1.0625rem] text-brand-800 hover:bg-[var(--color-fill)]">
      <svg viewBox="0 0 12 20" className="h-[1.1rem] w-2.5" aria-hidden>
        <path d="M10 2 2 10l8 8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </Link>
  );
}
