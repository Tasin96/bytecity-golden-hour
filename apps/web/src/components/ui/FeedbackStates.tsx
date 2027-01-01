import React from "react";
import { AlertCircle, Inbox, Lock, RefreshCw } from "lucide-react";

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`rounded bg-[#E3E7ED]/70 ${className}`} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rounded-lg border border-[#E3E7ED] bg-white p-4 space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-[#E3E7ED] bg-white p-4 space-y-3">
        <Skeleton className="h-5 w-48" />
        {[1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
}: {
  title: string;
  description?: string;
  icon?: React.ComponentType<{ className?: string }>;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-[#E3E7ED] bg-white px-6 py-10 text-center">
      <Icon className="mx-auto h-8 w-8 text-[#5B6576]" />
      <h3 className="mt-3 text-sm font-semibold text-[#111827]">{title}</h3>
      {description && <p className="mt-1 text-xs text-[#5B6576] max-w-md mx-auto">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-lg border border-[#B91C1C]/30 bg-white px-5 py-6">
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 text-[#B91C1C] shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-[#111827]">{title}</h3>
          <p className="mt-1 text-sm text-[#5B6576]">{message}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#E3E7ED] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ForbiddenState({
  title = "Access Restricted",
  message = "Your role or bank portal credentials do not permit viewing this record.",
}: {
  title?: string;
  message?: string;
}) {
  return (
    <div className="rounded-lg border border-[#E3E7ED] bg-white px-6 py-10 text-center">
      <Lock className="mx-auto h-8 w-8 text-[#B45309]" />
      <h3 className="mt-3 text-base font-semibold text-[#111827]">{title}</h3>
      <p className="mt-1 text-sm text-[#5B6576] max-w-md mx-auto">{message}</p>
    </div>
  );
}
