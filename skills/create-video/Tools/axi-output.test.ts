#!/usr/bin/env bun
import { describe, expect, test } from "bun:test";

import {
  formatAxiValue,
  renderAxiDetails,
  renderAxiError,
  renderAxiHelp,
  renderAxiJson,
  renderAxiRows,
  renderAxiScalar,
  renderAxiTable,
  truncateAxiText,
  validateAxiFlags,
} from "./axi-output.ts";

describe("formatAxiValue", () => {
  test("renders scalar and detail values compactly", () => {
    expect(formatAxiValue("ok")).toBe("ok");
    expect(formatAxiValue(3)).toBe("3");
    expect(formatAxiValue(false)).toBe("false");
    expect(formatAxiValue(null)).toBe("null");
    expect(formatAxiValue(undefined)).toBe("");
    expect(formatAxiValue(["a", 2, true])).toBe("a, 2, true");
    expect(formatAxiValue(new Date("2026-07-07T00:00:00.000Z"))).toBe("2026-07-07T00:00:00.000Z");
  });
});

describe("renderAxiDetails", () => {
  test("renders key-value detail lines", () => {
    expect(renderAxiDetails({ file: "rules/git-safety.md", enabled: true, hits: 2 })).toBe([
      "file: rules/git-safety.md",
      "enabled: true",
      "hits: 2",
    ].join("\n"));
  });
});

describe("renderAxiHelp", () => {
  test("renders concise indexed help", () => {
    expect(renderAxiHelp([
      { flag: "--json", description: "emit JSON" },
      { flag: "--limit <n>", description: "cap rows" },
    ])).toBe([
      "help[1]: --json - emit JSON",
      "help[2]: --limit <n> - cap rows",
    ].join("\n"));
  });
});

describe("renderAxiScalar", () => {
  test("renders scalar value, details, and help without blank lines", () => {
    expect(renderAxiScalar({
      label: "status",
      value: "ready",
      details: { worktree: "pai-axi-phase-5", count: 4 },
      help: [{ flag: "--json", description: "emit JSON" }],
    })).toBe([
      "status: ready",
      "worktree: pai-axi-phase-5",
      "count: 4",
      "help[1]: --json - emit JSON",
    ].join("\n"));
  });
});

describe("renderAxiRows", () => {
  test("renders rows with count n of total", () => {
    expect(renderAxiRows({
      label: "rule",
      rows: [
        { id: "git-safety", always: true },
        { id: "dbhub-prod", always: true },
      ],
      total: 5,
      help: [{ flag: "--all", description: "show every row" }],
    })).toBe([
      "rule count: 2 of 5",
      "rule[1]: id=git-safety always=true",
      "rule[2]: id=dbhub-prod always=true",
      "help[1]: --all - show every row",
    ].join("\n"));
  });

  test("renders explicit empty state", () => {
    expect(renderAxiRows({
      label: "workflow",
      rows: [],
      total: 0,
      empty: "no workflows matched",
    })).toBe([
      "workflow count: 0 of 0",
      "empty: no workflows matched",
    ].join("\n"));
  });
});

describe("truncateAxiText", () => {
  test("leaves short text unchanged", () => {
    expect(truncateAxiText("short", { maxChars: 10 })).toBe("short");
  });

  test("truncates long text and reports total chars", () => {
    expect(truncateAxiText("abcdefghijklmnopqrstuvwxyz", { maxChars: 10 })).toBe("abcdefghi… (26 chars total, truncated to 10)");
  });

  test("handles zero-length truncation limit", () => {
    expect(truncateAxiText("abc", { maxChars: 0 })).toBe("… (3 chars total, truncated to 0)");
  });
});

describe("renderAxiError", () => {
  test("renders structured stdout error JSON", () => {
    expect(renderAxiError({
      code: "BAD_INPUT",
      message: "bad input",
      details: { flag: "--oops", allowed: ["--json", "--help"] },
    })).toBe(JSON.stringify({
      ok: false,
      error: {
        code: "BAD_INPUT",
        message: "bad input",
        details: {
          flag: "--oops",
          allowed: "--json, --help",
        },
      },
    }));
  });
});

describe("validateAxiFlags", () => {
  test("accepts allowed long flags and --flag=value form", () => {
    expect(validateAxiFlags({
      args: ["--json", "--limit=3", "positional"],
      allowed: ["--json", "--limit"],
    })).toEqual({ ok: true, unknown: [] });
  });

  test("rejects unknown long flags loudly with structured error", () => {
    expect(validateAxiFlags({
      args: ["--json", "--bogus", "--other=value", "--bogus"],
      allowed: ["--json"],
    })).toEqual({
      ok: false,
      unknown: ["--bogus", "--other"],
      error: JSON.stringify({
        ok: false,
        error: {
          code: "UNKNOWN_FLAG",
          message: "unknown flags: --bogus, --other",
          details: { allowed: "--json" },
        },
      }),
    });
  });
});

describe("renderAxiJson", () => {
  test("retains pretty JSON mode", () => {
    expect(renderAxiJson({ ok: true, count: 1 })).toBe(JSON.stringify({ ok: true, count: 1 }, null, 2));
  });
});

describe("renderAxiTable", () => {
  test("projects TOON rows and quotes ambiguous values without changing other renderers", () => {
    expect(renderAxiTable({ label: "messages", fields: ["id", "text"], rows: [{ id: "a", text: ' commas, quotes " and\nnewline ' }], total: 3 })).toBe('messages[1]{id,text}:\n  a," commas, quotes \\" and\\nnewline "\ncount: 1 of 3');
    expect(renderAxiTable({ label: "messages", fields: ["id"], rows: [], empty: "0 unread" })).toContain("empty: 0 unread");
  });
});
