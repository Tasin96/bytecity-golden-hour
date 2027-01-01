import React from "react";

export function formatBdt(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "৳0";
  return `৳${Math.round(num).toLocaleString("en-US")}`;
}

export function formatUsd(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "$0.0000";
  return `$${num.toFixed(4)}`;
}

export function MoneyText({
  amount,
  className = "",
  align = "right",
}: {
  amount: number | string | null | undefined;
  className?: string;
  align?: "left" | "right";
}) {
  return (
    <span
      className={`tabular-nums font-medium ${align === "right" ? "text-right inline-block" : ""} ${className}`}
    >
      {formatBdt(amount)}
    </span>
  );
}
