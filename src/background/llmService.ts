// LLM client (§3). POSTs to ${baseUrl}/chat/completions with:
// - a configurable per-request timeout (AbortController)
// - provider-aware error classification and hints (see lib/provider.ts, lib/llmErrors.ts)
// - retries with backoff for transient failures only (429/5xx/network/timeout)
// - a one-shot fallback without response_format when the endpoint rejects JSON mode
// - an Ollama native /api/chat fallback when the OpenAI-compat path 404s
// Strips markdown fences before JSON.parse.

import type {
  Settings,
  LLMResponse,
  ExtractedField,
  Profile,
  CompanyHistoryEntry,
  PageContext,
} from "../types";
import { SYSTEM_PROMPT, buildUserMessage } from "../lib/promptBuilder";
import type { TokenMap } from "../lib/tokens";
import { detectProvider, PROVIDERS, type LLMProvider } from "../lib/provider";
import {
  LLMError,
  classify,
  fromFetchFailure,
  type LLMErrorKind,
} from "../lib/llmErrors";

export interface LLMRequestPayload {
  fields: ExtractedField[];
  profile: Profile;
  tokenMap: TokenMap;
  companyHistory: CompanyHistoryEntry[];
  fileLabels: string[];
  pageContext: PageContext;
  resumeContent?: string;
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3; // initial attempt + 2 retries
const BACKOFF_MS = [500, 1500];
const RETRY_AFTER_CAP_MS = 10_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timeoutMsFor(settings: Settings): number {
  const t = settings.llm.timeoutMs;
  return typeof t === "number" && t > 0 ? t : DEFAULT_TIMEOUT_MS;
}

function buildHeaders(settings: Settings): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.llm.apiKey) headers["Authorization"] = `Bearer ${settings.llm.apiKey}`;
  return headers;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, RETRY_AFTER_CAP_MS);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), RETRY_AFTER_CAP_MS);
  return undefined;
}

async function rawChat(
  settings: Settings,
  messages: ChatMessage[],
  jsonMode: boolean,
  provider: LLMProvider,
  timeoutMs: number
): Promise<string> {
  const url = `${settings.llm.baseUrl.replace(/\/$/, "")}/chat/completions`;
  const body: Record<string, unknown> = {
    model: settings.llm.modelId,
    messages,
    temperature: 0.1,
  };
  if (jsonMode) body["response_format"] = { type: "json_object" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    try {
      res = await fetch(url, {
        method: "POST",
        headers: buildHeaders(settings),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (e) {
      throw fromFetchFailure(e, provider, timeoutMs);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const { kind, dropResponseFormat } = classify(res.status, text, provider);
      throw new LLMError({
        kind,
        provider,
        status: res.status,
        detail: text ? text.slice(0, 200) : undefined,
        retryAfterMs: parseRetryAfter(res.headers.get("Retry-After")),
        dropResponseFormat,
      });
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new LLMError({
        kind: "badResponse",
        provider,
        detail: "No message content in the API response.",
      });
    }
    return content;
  } finally {
    clearTimeout(timer);
  }
}

// Fallback for Ollama builds/versions that lack the OpenAI-compat route:
// POST {base}/api/chat with format:"json" (Ollama native structured output).
async function ollamaNativeChat(
  settings: Settings,
  messages: ChatMessage[],
  timeoutMs: number
): Promise<string> {
  const base = settings.llm.baseUrl.replace(/\/$/, "").replace(/\/v1$/, "");
  const url = `${base}/api/chat`;
  const body: Record<string, unknown> = {
    model: settings.llm.modelId,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    stream: false,
    format: "json",
    options: { temperature: 0.1 },
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: buildHeaders(settings),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      const { kind, dropResponseFormat } = classify(res.status, text, "ollama");
      throw new LLMError({
        kind,
        provider: "ollama",
        status: res.status,
        detail: text ? text.slice(0, 200) : undefined,
        dropResponseFormat,
      });
    }
    const data = JSON.parse(text);
    const content = data?.message?.content;
    if (typeof content !== "string") {
      throw new LLMError({ kind: "badResponse", provider: "ollama", detail: "No message content in the Ollama response." });
    }
    return content;
  } catch (e) {
    if (e instanceof LLMError) throw e;
    throw fromFetchFailure(e, "ollama", timeoutMs);
  } finally {
    clearTimeout(timer);
  }
}

function stripFences(text: string): string {
  return text.replace(/```json/g, "").replace(/```/g, "").trim();
}

export function parseLLMResponse(raw: string, provider: LLMProvider = "generic"): LLMResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(raw));
  } catch (e) {
    throw new LLMError({
      kind: "badResponse",
      provider,
      detail: `Response was not valid JSON (${(e as Error).message}).`,
    });
  }
  const r = parsed as LLMResponse;
  if (!r || !Array.isArray(r.fields)) {
    throw new LLMError({
      kind: "badResponse",
      provider,
      detail: "Response is missing the 'fields' array.",
    });
  }
  for (const f of r.fields) {
    if (typeof f.fieldId !== "string") {
      throw new LLMError({ kind: "badResponse", provider, detail: "A field is missing its fieldId." });
    }
    if (f.confidence !== "high" && f.confidence !== "medium" && f.confidence !== "low") {
      f.confidence = "low";
    }
  }
  return r;
}

export async function callLLM(settings: Settings, req: LLMRequestPayload): Promise<LLMResponse> {
  const provider = detectProvider(settings.llm.baseUrl);
  const timeoutMs = timeoutMsFor(settings);
  if (!settings.llm.baseUrl?.trim()) {
    throw new LLMError({
      kind: "unknown",
      provider,
      detail: "No assistant address set. Enter the base URL in Settings → AI assistant.",
    });
  }
  if (PROVIDERS[provider].requiresKey && !settings.llm.apiKey?.trim()) {
    throw new LLMError({
      kind: "auth",
      provider,
      detail: "No API key set for this provider. Add one in Settings → AI assistant.",
    });
  }
  if (!settings.llm.modelId?.trim()) {
    throw new LLMError({
      kind: "unknown",
      provider,
      detail: "No model name set. Enter one in Settings → AI assistant.",
    });
  }
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserMessage(req) },
  ];

  let jsonMode = true;
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      const retryAfter =
        lastError instanceof LLMError && lastError.retryAfterMs
          ? lastError.retryAfterMs
          : BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)];
      await sleep(retryAfter + Math.random() * 200);
    }
    try {
      let raw: string;
      try {
        raw = await rawChat(settings, messages, jsonMode, provider, timeoutMs);
      } catch (e) {
        if (e instanceof LLMError && e.dropResponseFormat && jsonMode) {
          // Endpoint rejected JSON mode; retry once without it.
          jsonMode = false;
          raw = await rawChat(settings, messages, false, provider, timeoutMs);
        } else {
          throw e;
        }
      }
      return parseLLMResponse(raw, provider);
    } catch (e) {
      lastError = e;
      if (e instanceof LLMError && !e.retryable) {
        // Non-transient. For Ollama, a 404 on the OpenAI-compat route may mean
        // this build lacks it — give the native API exactly one try.
        if (e.kind === "notFound" && provider === "ollama") {
          try {
            const raw = await ollamaNativeChat(settings, messages, timeoutMs);
            return parseLLMResponse(raw, "ollama");
          } catch (fallbackErr) {
            throw fallbackErr;
          }
        }
        throw e;
      }
      if (e instanceof SyntaxError) {
        throw new LLMError({ kind: "badResponse", provider, detail: e.message });
      }
      // retryable — continue to the next attempt
    }
  }

  if (lastError instanceof LLMError) throw lastError;
  throw new LLMError({
    kind: "unknown",
    provider,
    detail: "All attempts failed.",
  });
}

// Lightweight connectivity probe used by the options-page Test Connection button.
export async function testConnection(
  settings: Settings
): Promise<{ success: boolean; message: string; latencyMs?: number }> {
  const provider = detectProvider(settings.llm.baseUrl);
  const timeoutMs = timeoutMsFor(settings);
  const start = performance.now();
  try {
    const content = await rawChat(
      settings,
      [{ role: "user", content: "Reply with the single word: ok" }],
      false,
      provider,
      timeoutMs
    );
    const latencyMs = Math.round(performance.now() - start);
    return { success: true, message: `ok (replied "${content.trim().slice(0, 40)}")`, latencyMs };
  } catch (e) {
    const latencyMs = Math.round(performance.now() - start);
    const message =
      e instanceof LLMError
        ? e.message
        : `Unexpected failure: ${e instanceof Error ? e.message : String(e)}`;
    return { success: false, message, latencyMs };
  }
}

export type { LLMProvider, LLMErrorKind };
export { PROVIDERS };
