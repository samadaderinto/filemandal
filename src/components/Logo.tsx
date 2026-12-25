import React from 'react';

export interface LogoProps {
  readonly size?: number;
  readonly showWordmark?: boolean;
}

export const Logo: React.FC<LogoProps> = ({ size = 34, showWordmark = true }) => {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="FilemanDAL Logo"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="filemandal-bg" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4F46E5" />
            <stop offset="55%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#0EA5E9" />
          </linearGradient>
          <linearGradient id="filemandal-fold" x1="36" y1="14" x2="50" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#E0F2FE" />
            <stop offset="100%" stopColor="#93C5FD" />
          </linearGradient>
        </defs>
        <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#filemandal-bg)" />
        <path
          d="M19 15C19 13.3431 20.3431 12 22 12H38L48 22V48C48 49.6569 46.6569 51 45 51H22C20.3431 51 19 49.6569 19 48V15Z"
          fill="white"
          fillOpacity="0.96"
        />
        <path d="M38 12L48 22H40C38.8954 22 38 21.1046 38 20V12Z" fill="url(#filemandal-fold)" />
        <path
          d="M26 29H39M26 35H41M26 41H34"
          stroke="#2563EB"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="43" cy="43" r="8" fill="#0F172A" />
        <path d="M43 38.5L46.5 43L43 47.5L39.5 43L43 38.5Z" fill="#38BDF8" />
      </svg>
      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
            fileman<span className="text-blue-600 dark:text-sky-400">DAL</span>
          </span>
          <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Local Workspace
          </span>
        </div>
      )}
    </div>
  );
};
