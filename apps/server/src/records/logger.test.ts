import { describe, expect, it } from "vitest";
import { logger, maskPhoneNumbers, resetLogSink, setLogSink } from "./logger.js";

describe("masked logger (private logs)", () => {
  it("masks Bangladesh and international phone numbers while keeping bank IDs", () => {
    const raw =
      "Victim called from 01712345678 and +880 1812-345679 about BC-99887766112 and TX-554433";
    const masked = maskPhoneNumbers(raw);

    expect(masked).not.toContain("01712345678");
    expect(masked).not.toContain("1812-345679");
    expect(masked).toContain("[PHONE:**78]");
    expect(masked).toContain("[PHONE:**79]");
    expect(masked).toContain("BC-99887766112");
    expect(masked).toContain("TX-554433");
  });

  it("masks Bangla-digit phone numbers and nested phone fields across emitted log lines", () => {
    const lines: string[] = [];
    setLogSink((line) => lines.push(line));
    try {
      logger.info("cases", "Caller phone: ০১৭১২৩৪৫৬৭৮ reported fraud", {
        caller_phone: "01911223344",
        nested: {
          note: "call back +8801711002233 ASAP",
          accountId: "DW-102030",
        },
      });
    } finally {
      resetLogSink();
    }

    const combined = lines.join("\n");
    expect(combined).not.toContain("০১৭১২৩৪৫৬৭৮");
    expect(combined).not.toContain("01911223344");
    expect(combined).not.toContain("01711002233");
    expect(combined).toContain("[PHONE:**78]");
    expect(combined).toContain("[PHONE:**44]");
    expect(combined).toContain("[PHONE:**33]");
    expect(combined).toContain("DW-102030");
  });
});
