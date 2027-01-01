export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  ts: string;
  level: LogLevel;
  scope: string;
  msg: string;
  meta?: unknown;
}

export type LogSink = (line: string, entry: LogEntry) => void;

const BANGLA_DIGITS: Record<string, string> = {
  "০": "0",
  "১": "1",
  "২": "2",
  "৩": "3",
  "৪": "4",
  "৫": "5",
  "৬": "6",
  "৭": "7",
  "৮": "8",
  "৯": "9",
};

function normalizeDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BANGLA_DIGITS[ch] ?? ch);
}

/**
 * Masks phone numbers (Bangladesh local/international and general formatted phone numbers)
 * so raw phone numbers never appear in application logs.
 * Keeps non-phone account/transaction/case IDs (e.g. TX-1001, BC-123456) intact.
 */
export function maskPhoneNumbers(input: string): string {
  // Normalize Bangla digits first only inside candidate phone patterns via callback
  // Pattern 1: Explicit BD international or local mobile numbers (+8801..., 8801..., 01X-XXXX-XXXX)
  let out = input.replace(
    /(?:\+?880[\s\-().]*|0)1[3-9](?:[\s\-().]*[0-9০-৯]){8}\b/g,
    (match) => {
      const digits = normalizeDigits(match).replace(/\D/g, "");
      const tail = digits.slice(-2);
      return `[PHONE:**${tail}]`;
    }
  );

  // Pattern 2: Generic international phone numbers (+<cc> <digits...>, >= 8 digits total)
  out = out.replace(
    /(?<![A-Za-z0-9_-])\+[1-9][0-9০-৯\s\-().]{7,18}[0-9০-৯](?![A-Za-z0-9_-])/g,
    (match) => {
      const digits = normalizeDigits(match).replace(/\D/g, "");
      if (digits.length < 8) return match;
      const tail = digits.slice(-2);
      return `[PHONE:**${tail}]`;
    }
  );

  // Pattern 3: 10-13 digit standalone phone-like runs (only when preceded by phone context or standard 11-digit BD mobile)
  out = out.replace(
    /\b(phone|mobile|tel|contact|call|number|ফোন|মোবাইল|নম্বর)\s*[:=#-]?\s*([0-9০-৯][0-9০-৯\s\-().]{6,16}[0-9০-৯])/gi,
    (_full, label: string, num: string) => {
      const digits = normalizeDigits(num).replace(/\D/g, "");
      if (digits.length < 7) return `${label}: ${num}`;
      return `${label}: [PHONE:**${digits.slice(-2)}]`;
    }
  );

  return out;
}

const SENSITIVE_KEY_RE = /^(phone|mobile|phone_number|caller_phone|otp_phone|telephone)$/i;

export function sanitizeForLog(value: unknown, keyHint?: string, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    if (keyHint && SENSITIVE_KEY_RE.test(keyHint)) {
      const digits = normalizeDigits(value).replace(/\D/g, "");
      return digits.length >= 4 ? `[PHONE:**${digits.slice(-2)}]` : "[PHONE:**]";
    }
    return maskPhoneNumbers(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    if (keyHint && SENSITIVE_KEY_RE.test(keyHint)) {
      return "[PHONE:**]";
    }
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: maskPhoneNumbers(value.message),
      stack: value.stack ? maskPhoneNumbers(value.stack) : undefined,
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, undefined, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeForLog(v, k, seen);
    }
    return out;
  }

  return String(value);
}

let activeSink: LogSink = (line, entry) => {
  if (entry.level === "error") {
    process.stderr.write(line + "\n");
  } else {
    process.stdout.write(line + "\n");
  }
};

export function setLogSink(sink: LogSink): void {
  activeSink = sink;
}

export function resetLogSink(): void {
  activeSink = (line, entry) => {
    if (entry.level === "error") {
      process.stderr.write(line + "\n");
    } else {
      process.stdout.write(line + "\n");
    }
  };
}

export function logEvent(level: LogLevel, scope: string, message: string, meta?: unknown): LogEntry {
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    scope: maskPhoneNumbers(scope),
    msg: maskPhoneNumbers(message),
    ...(meta !== undefined ? { meta: sanitizeForLog(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  activeSink(line, entry);
  return entry;
}

export const logger = {
  debug: (scope: string, msg: string, meta?: unknown) => logEvent("debug", scope, msg, meta),
  info: (scope: string, msg: string, meta?: unknown) => logEvent("info", scope, msg, meta),
  warn: (scope: string, msg: string, meta?: unknown) => logEvent("warn", scope, msg, meta),
  error: (scope: string, msg: string, meta?: unknown) => logEvent("error", scope, msg, meta),
};
