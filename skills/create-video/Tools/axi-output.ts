/**
 * Dependency-free helpers for AXI-style CLI output.
 *
 * AXI defaults are compact, explicit, script-friendly stdout lines:
 * - counts say what was shown and what exists
 * - empty states are first-class
 * - long text names total size and truncation
 * - errors render as one structured JSON stdout record
 * - unknown flags fail loudly before work runs
 */

export type AxiScalar = string | number | boolean | null | undefined | Date;
export type AxiDetailValue = AxiScalar | AxiScalar[];
export type AxiDetails = Record<string, AxiDetailValue>;
export type AxiRow = Record<string, AxiDetailValue>;

export interface AxiHelpOption {
  flag: string;
  description: string;
}

export interface AxiScalarOptions {
  label: string;
  value: AxiScalar;
  details?: AxiDetails;
  help?: AxiHelpOption[];
}

export interface AxiRowsOptions {
  label: string;
  rows: AxiRow[];
  total?: number;
  empty?: string;
  help?: AxiHelpOption[];
}

export interface AxiTruncateOptions {
  maxChars: number;
  marker?: string;
}

export interface AxiErrorInput {
  code: string;
  message: string;
  details?: AxiDetails;
}

export interface AxiFlagValidation {
  ok: boolean;
  unknown: string[];
  error?: string;
}

export interface AxiFlagValidationOptions {
  args: string[];
  allowed: readonly string[];
}

export function formatAxiValue(value: AxiDetailValue): string {
  if (value === undefined) return "";
  if (value === null) return "null";
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(formatAxiValue).join(", ");
  return String(value);
}

export function renderAxiHelp(help: readonly AxiHelpOption[] = []): string {
  return help.map((item, index) => `help[${index + 1}]: ${item.flag} - ${item.description}`).join("\n");
}

export function renderAxiDetails(details: AxiDetails = {}): string {
  return Object.entries(details)
    .map(([key, value]) => `${key}: ${formatAxiValue(value)}`)
    .join("\n");
}

export function renderAxiScalar(options: AxiScalarOptions): string {
  return compactLines([
    `${options.label}: ${formatAxiValue(options.value)}`,
    renderAxiDetails(options.details),
    renderAxiHelp(options.help),
  ]);
}

export function renderAxiRows(options: AxiRowsOptions): string {
  const shown = options.rows.length;
  const total = options.total ?? shown;
  const lines = [`${options.label} count: ${shown} of ${total}`];

  if (shown === 0) {
    lines.push(`empty: ${options.empty ?? `no ${options.label}`}`);
  } else {
    options.rows.forEach((row, index) => {
      const fields = Object.entries(row)
        .map(([key, value]) => `${key}=${formatAxiValue(value)}`)
        .join(" ");
      lines.push(`${options.label}[${index + 1}]: ${fields}`);
    });
  }

  lines.push(renderAxiHelp(options.help));
  return compactLines(lines);
}

/** TOON table with a deliberately explicit projection and total. Existing renderers stay unchanged. */
export function renderAxiTable(options: { label: string; fields: readonly string[]; rows: AxiRow[]; total?: number; empty?: string; help?: AxiHelpOption[] }): string {
  const lines = [`${options.label}[${options.rows.length}]{${options.fields.join(",")}}:`];
  for (const row of options.rows) {
    lines.push("  " + options.fields.map(field => {
      const value = formatAxiValue(row[field]);
      return value === "" || /[,"\n\r\t\\]/.test(value) || value.trim() !== value ? JSON.stringify(value) : value;
    }).join(","));
  }
  lines.push(`count: ${options.rows.length} of ${options.total ?? options.rows.length}`);
  if (options.rows.length === 0) lines.push(`empty: ${options.empty ?? `no ${options.label}`}`);
  lines.push(renderAxiHelp(options.help));
  return compactLines(lines);
}

export function truncateAxiText(text: string, options: AxiTruncateOptions): string {
  const maxChars = Math.max(0, Math.floor(options.maxChars));
  if (text.length <= maxChars) return text;

  const marker = options.marker ?? "…";
  const visibleChars = Math.max(0, maxChars - marker.length);
  return `${text.slice(0, visibleChars)}${marker} (${text.length} chars total, truncated to ${maxChars})`;
}

export function renderAxiError(input: AxiErrorInput): string {
  return JSON.stringify({
    ok: false,
    error: {
      code: input.code,
      message: input.message,
      ...(input.details ? { details: normalizeDetails(input.details) } : {}),
    },
  });
}

export function validateAxiFlags(options: AxiFlagValidationOptions): AxiFlagValidation {
  const allowed = new Set(options.allowed);
  const unknown = options.args
    .filter((arg) => arg.startsWith("--") && arg !== "--")
    .map((arg) => arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg)
    .filter((flag) => !allowed.has(flag));

  const uniqueUnknown = [...new Set(unknown)];
  if (uniqueUnknown.length === 0) return { ok: true, unknown: [] };

  return {
    ok: false,
    unknown: uniqueUnknown,
    error: renderAxiError({
      code: "UNKNOWN_FLAG",
      message: `unknown flag${uniqueUnknown.length === 1 ? "" : "s"}: ${uniqueUnknown.join(", ")}`,
      details: { allowed: [...allowed] },
    }),
  };
}

export function renderAxiJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function compactLines(lines: Array<string | undefined>): string {
  return lines.filter((line): line is string => Boolean(line && line.length > 0)).join("\n");
}

function normalizeDetails(details: AxiDetails): Record<string, string> {
  return Object.fromEntries(Object.entries(details).map(([key, value]) => [key, formatAxiValue(value)]));
}
