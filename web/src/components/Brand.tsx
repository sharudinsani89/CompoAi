/** MarkingPod logo: an iOS-style blue tile with a tick, and the wordmark. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id="mp-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2a8cff" />
          <stop offset="1" stopColor="#0066cc" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="7.2" fill="url(#mp-g)" />
      <path d="M9 16.5l4.5 4.5L23 11.5" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-semibold tracking-tight text-slate-900 ${className}`}>
      Marking<span className="text-brand-700">Pod</span>
    </span>
  );
}
