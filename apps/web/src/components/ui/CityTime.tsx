import React, { useEffect, useState } from "react";
import { Clock } from "lucide-react";

function formatInDhaka(iso: string, includeDate = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    ...(includeDate ? { day: "2-digit", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function formatRealLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function CityTime({
  cityIso,
  realIso,
  includeDate = false,
  className = "",
}: {
  cityIso: string | null | undefined;
  realIso?: string | null;
  includeDate?: boolean;
  className?: string;
}) {
  if (!cityIso) return <span className={`text-[#5B6576] ${className}`}>—</span>;

  const tooltip = `City time (Asia/Dhaka): ${formatInDhaka(cityIso, true)} · Real time: ${formatRealLocal(
    realIso ?? cityIso
  )}`;

  return (
    <time
      dateTime={cityIso}
      title={tooltip}
      className={`inline-flex items-center gap-1 tabular-nums text-[#111827] underline decoration-dotted decoration-[#E3E7ED] underline-offset-2 cursor-help ${className}`}
    >
      {formatInDhaka(cityIso, includeDate)}
    </time>
  );
}

export function ExpiryCountdown({
  confirmByIso,
}: {
  confirmByIso: string | null | undefined;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!confirmByIso) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, [confirmByIso]);

  if (!confirmByIso) return <span className="text-[#5B6576]">—</span>;
  const targetMs = new Date(confirmByIso).getTime();
  if (Number.isNaN(targetMs)) return <span className="text-[#5B6576]">{confirmByIso}</span>;

  const diffMin = Math.round((targetMs - nowMs) / 60000);
  const cityAt = formatInDhaka(confirmByIso, false);

  return (
    <span
      title={`Confirm deadline (City time): ${cityAt} · Real time: ${formatRealLocal(confirmByIso)}`}
      className={`inline-flex items-center gap-1 tabular-nums text-xs font-medium ${
        diffMin <= 5 ? "text-[#B45309]" : "text-[#5B6576]"
      }`}
    >
      <Clock className="h-3 w-3 shrink-0" />
      <span>{cityAt}</span>
      {diffMin > 0 && diffMin < 180 && <span className="text-[11px]">({diffMin}m left)</span>}
    </span>
  );
}
