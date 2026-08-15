// Structured LLM error + classification.
// Every failure in the LLM pipeline is normalized to an LLMError carrying a
// kind, the detected provider, and a provider-specific hint. The composed
// `message` reads naturally when surfaced verbatim (alert / status line).

import { hintFor, type LLMErrorKind, type LLMProvider } from "./provider";

export type { LLMErrorKind };

// Kinds that are transient and worth retrying.
const RETRYABLE: ReadonlySet<LLMErrorKind> = new Set([
  "rateLimit",
  "server",
  "network",
  "timeout",
]);

// Detect and strip HTML markup from error detail text so that raw HTML
// error pages (e.g. "Internal Server Error" pages) are not shown to the user.
function stripHtml(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// Pull a human-readable message out of a JSON error body. Handles shapes like
// {"error":"..."}, {"message":"..."}, {"detail":"..."}, and
// {"error":{"message":"..."}}. Returns null when nothing usable is found.
function extractJsonMessage(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  const unwrap = (value: unknown, depth = 0): unknown => {
    // Recursively parse JSON-looking strings (handles escaped nested bodies).
    if (typeof value === "string" && value.trim().startsWith("{") && depth < 4) {
      try {
        return unwrap(JSON.parse(value), depth + 1);
      } catch {
        return value;
      }
    }
    return value;
  };
  const pick = (node: unknown): string | null => {
    const n = unwrap(node);
    if (typeof n === "string" && n.trim() && !n.trim().startsWith("{")) return n.trim();
    if (n && typeof n === "object") {
      const inner = n as Record<string, unknown>;
      for (const key of ["message", "error", "detail", "reason"]) {
        const found = pick(inner[key]);
        if (found) return found;
      }
    }
    return null;
  };
  // Prefer top-level message/error/detail; fall back to nested error object.
  return pick(obj.message) ?? pick(obj.error) ?? pick(obj.detail) ?? null;
}

// Normalize a raw error body (HTML page or JSON) into a short, readable
// message. Returns an empty string when nothing useful remains.
function sanitizeDetail(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  // JSON error bodies.
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return extractJsonMessage(trimmed) ?? "";
  }
  // HTML error pages.
  if (/^<[!/\w]/i.test(trimmed) || trimmed.includes("<html") || trimmed.includes("<!doctype")) {
    const noTags = stripHtml(trimmed);
    if (noTags.length < 8 || /^["'=]/.test(noTags)) return "";
    return noTags;
  }
  // Plain text — collapse internal whitespace/newlines only.
  return trimmed.replace(/\s{2,}/g, " ").trim();
}

// Recognize provider bodies that indicate a missing/invalid model and replace
// the raw JSON (e.g. {"error":"model is required"}) with a short, clear message.
function modelRequiredDetail(text: string): string | null {
  const t = text.toLowerCase();
  const modelRelated =
    /model/.test(t) &&
    /(required|missing|must|invalid|not (found|set|specified)|empty|specify|choose|no model)/.test(t);
  if (modelRelated) {
    return "No valid model was found. Set a model name in Settings → AI assistant and check the id.";
  }
  return null;
}

const DESCRIPTIONS: Record<LLMErrorKind, string> = {
  auth: "Authentication failed (HTTP 401/403).",
  notFound: "Not found (HTTP 404) — the endpoint or model id may be wrong.",
  contextLength: "The request was too long for the model's context window.",
  rateLimit: "Rate limited (HTTP 429).",
  server: "The provider's server failed (HTTP 5xx).",
  timeout: "The request timed out.",
  network: "Network error — the server could not be reached.",
  badResponse: "The server responded but with an unusable answer.",
  unknown: "The request failed.",
};

const CONTEXT_MARKERS = [
  "context_length_exceeded",
  "maximum context length",
  "too many tokens",
  "prompt is too long",
  "context length",
  "exceeds the length",
];

const RESPONSE_FORMAT_MARKERS = [
  "response_format",
  "json_object",
  "response format",
  "structured output",
];

export interface ClassifyResult {
  kind: LLMErrorKind;
  // When the 400/422 body indicates the endpoint rejected response_format,
  // the client should retry once without it.
  dropResponseFormat: boolean;
}

export function classify(
  status: number,
  bodyText: string,
  provider: LLMProvider
): ClassifyResult {
  const body = bodyText.toLowerCase();
  const mentions = (list: string[]) => list.some((m) => body.includes(m));

  switch (status) {
    case 401:
    case 403:
      return { kind: "auth", dropResponseFormat: false };
    case 404:
      return { kind: "notFound", dropResponseFormat: false };
    case 413:
      return { kind: "contextLength", dropResponseFormat: false };
    case 429:
      return { kind: "rateLimit", dropResponseFormat: false };
    case 400:
    case 422:
      if (mentions(CONTEXT_MARKERS)) {
        return { kind: "contextLength", dropResponseFormat: false };
      }
      if (
        mentions(RESPONSE_FORMAT_MARKERS) ||
        provider === "generic" ||
        provider === "lmstudio"
      ) {
        return { kind: "badResponse", dropResponseFormat: true };
      }
      if (mentions(["model", "not found", "does not exist", "invalid model"])) {
        return { kind: "notFound", dropResponseFormat: false };
      }
      return { kind: "unknown", dropResponseFormat: false };
    default:
      if (status >= 500) return { kind: "server", dropResponseFormat: false };
      return { kind: "unknown", dropResponseFormat: false };
  }
}

export function isRetryable(kind: LLMErrorKind): boolean {
  return RETRYABLE.has(kind);
}

export class LLMError extends Error {
  readonly kind: LLMErrorKind;
  readonly status?: number;
  readonly provider: LLMProvider;
  readonly hint: string;
  readonly retryable: boolean;
  // Suggested wait before a retry (ms), from Retry-After on 429 when present.
  readonly retryAfterMs?: number;
  // True when the endpoint rejected the JSON-mode request and the client
  // should retry once without response_format.
  readonly dropResponseFormat: boolean;

  constructor(args: {
    kind: LLMErrorKind;
    provider: LLMProvider;
    status?: number;
    detail?: string;
    retryAfterMs?: number;
    dropResponseFormat?: boolean;
  }) {
    const { kind, provider, status, retryAfterMs, dropResponseFormat } = args;
    const hint = hintFor(kind, provider);
    const parts = [DESCRIPTIONS[kind]];
    let detail = args.detail ? sanitizeDetail(args.detail) : "";
    if (!detail && args.detail) {
      const modelMsg = modelRequiredDetail(args.detail);
      if (modelMsg) detail = modelMsg;
    }
    if (detail) parts.push(detail);
    parts.push(hint);
    super(parts.join(" "));
    this.name = "LLMError";
    this.kind = kind;
    this.status = status;
    this.provider = provider;
    this.hint = hint;
    this.retryable = isRetryable(kind);
    this.retryAfterMs = retryAfterMs;
    this.dropResponseFormat = dropResponseFormat ?? false;
  }
}

export function fromFetchFailure(err: unknown, provider: LLMProvider, timeoutMs: number): LLMError {
  if (err instanceof DOMException && err.name === "AbortError") {
    return new LLMError({
      kind: "timeout",
      provider,
      detail: `No response within ${Math.round(timeoutMs / 1000)}s.`,
    });
  }
  // fetch() rejects with TypeError for network-level failures (DNS, CORS, refused).
  if (err instanceof TypeError) {
    return new LLMError({
      kind: "network",
      provider,
      detail: err.message || "connection failed",
    });
  }
  return new LLMError({
    kind: "unknown",
    provider,
    detail: err instanceof Error ? err.message : String(err),
  });
}
