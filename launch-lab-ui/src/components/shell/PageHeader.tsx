import React from "react";
import { ChevronLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** A way back for screens below the dock's level (a job, a dataset). */
  back?: { label: string; to?: string };
  actions?: React.ReactNode;
  className?: string;
}

/** Title block shared by every screen; navigation itself lives in the dock. */
const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, back, actions, className }) => {
  const navigate = useNavigate();
  return (
    <header className={cn("mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pt-4 sm:pt-6", className)}>
      <div className="min-w-0">
        {back && (
          <button
            type="button"
            onClick={() => (back.to ? navigate(back.to) : navigate(-1))}
            className="-ml-1 mb-2 inline-flex items-center gap-0.5 rounded-full py-1 pr-2 text-sm text-gray-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="h-4 w-4" />
            {back.label}
          </button>
        )}
        <h1 className="font-display text-[clamp(1.75rem,2.6vw+1rem,2.5rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-white">
          {title}
        </h1>
        {subtitle && <p className="mt-2 max-w-[62ch] text-[15px] leading-relaxed text-gray-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
};

export default PageHeader;
