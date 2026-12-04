import React from "react";
import { cn } from "@/lib/utils";

interface LogoProps extends React.HTMLAttributes<HTMLDivElement> {
  iconOnly?: boolean;
}

/** Launch Lab mark: a two-link arm with an open gripper, on a brand-orange tile. */
export const LogoMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("h-8 w-8 shrink-0", className)}>
    <rect width="32" height="32" rx="9" fill="#EF8633" />
    <g fill="none" stroke="#0B1628" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 25h9" />
      <path d="M12.5 25v-4.5l5-6.5 6 2.5" />
      <path d="M23.5 17l1.8-3.4M23.5 17l3.4 1.6" />
    </g>
    <circle cx="12.5" cy="20.5" r="2" fill="#0B1628" />
    <circle cx="17.5" cy="14" r="2" fill="#0B1628" />
  </svg>
);

const Logo: React.FC<LogoProps> = ({ className, iconOnly = false }) => {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      {!iconOnly && (
        <span className="font-display text-xl font-semibold tracking-tight text-white">Launch Lab</span>
      )}
    </div>
  );
};

export default Logo;
