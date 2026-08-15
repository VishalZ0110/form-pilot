// Provider detection + per-provider metadata/hints.
// The extension speaks the OpenAI-compatible chat/completions API, but
// different providers have distinct quirks (auth, model ids, rate limits,
// context windows). We infer the provider from the configured base URL and
// tailor error hints accordingly.

export type LLMErrorKind =
  | "auth"
  | "notFound"
  | "contextLength"
  | "rateLimit"
  | "server"
  | "timeout"
  | "network"
  | "badResponse"
  | "unknown";

export type LLMProvider =
  | "openai"
  | "ollama"
  | "groq"
  | "together"
  | "openrouter"
  | "lmstudio"
  | "generic";

export interface ProviderInfo {
  label: string;
  // Whether the endpoint is known to accept `response_format: {type:"json_object"}`.
  // Local/unknown servers may reject it; the client falls back regardless, but
  // this lets the fallback trigger faster for known-unsupported endpoints.
  supportsJsonMode: boolean;
  // Local servers need no API key; remote ones do.
  requiresKey: boolean;
}

export const PROVIDERS: Record<LLMProvider, ProviderInfo> = {
  openai: { label: "OpenAI", supportsJsonMode: true, requiresKey: true },
  ollama: { label: "Ollama", supportsJsonMode: true, requiresKey: false },
  groq: { label: "Groq", supportsJsonMode: true, requiresKey: true },
  together: { label: "Together AI", supportsJsonMode: true, requiresKey: true },
  openrouter: { label: "OpenRouter", supportsJsonMode: true, requiresKey: true },
  lmstudio: { label: "LM Studio", supportsJsonMode: false, requiresKey: false },
  generic: { label: "OpenAI-compatible server", supportsJsonMode: false, requiresKey: false },
};

function isLocalHost(host: string): boolean {
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local")
  );
}

export function detectProvider(baseUrl: string): LLMProvider {
  let host = "";
  let port = "";
  try {
    const u = new URL(baseUrl);
    host = u.hostname.toLowerCase();
    port = u.port;
  } catch {
    return "generic";
  }
  if (host === "api.openai.com") return "openai";
  if (host === "api.groq.com") return "groq";
  if (host === "api.together.xyz") return "together";
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) return "openrouter";
  if (isLocalHost(host)) {
    if (port === "1234") return "lmstudio";
    // Most common local default; hints are phrased to cover any local server.
    return "ollama";
  }
  return "generic";
}

// Generic hint per error kind, shown when no provider-specific hint applies.
const GENERIC_HINTS: Record<LLMErrorKind, string> = {
  auth: "Check the API key for this base URL.",
  notFound: "Check the model id and that the base URL ends with the API path (e.g. .../v1).",
  contextLength:
    "The prompt exceeds the model's context window — shorten the shared resume text or pick a model with a larger context.",
  rateLimit: "The provider rate-limited the request — wait a moment and try again.",
  server: "The provider's server returned an error — try again shortly.",
  timeout: "The request timed out — the model may be busy or slow; raise the timeout or use a faster/smaller model.",
  network: "Could not reach the server — check the base URL, that it is running, and network access.",
  badResponse:
    "The model did not return the expected JSON — try a more capable model or verify the model id.",
  unknown: "Check the base URL, model id, and connection, then try again.",
};

// Provider-specific overrides; fall back to GENERIC_HINTS.
const PROVIDER_HINTS: Record<LLMProvider, Partial<Record<LLMErrorKind, string>>> = {
  openai: {
    auth: "API key missing or invalid — check https://platform.openai.com/api-keys",
    rateLimit: "Rate limited — check usage/limits at https://platform.openai.com/usage",
  },
  ollama: {
    auth: "Local servers need no API key — clear the API key field if one is set.",
    notFound: "Model not found — run `ollama pull <model>` and check `ollama list`.",
    network: "Could not reach the local server — is Ollama running? (`ollama serve`, default http://localhost:11434)",
    contextLength:
      "The prompt exceeds the model's context window — shorten the shared resume text or use a larger model; when using Ollama, raise `OLLAMA_CONTEXT_LENGTH` (e.g. 16384).",
    timeout:
      "The request timed out — local inference can be slow on large prompts/models; raise the timeout or use a smaller model.",
  },
  groq: {
    auth: "API key missing or invalid — check your key at https://console.groq.com/keys",
    notFound: "Model not found — use a Groq model id, e.g. `llama-3.3-70b-versatile`.",
    rateLimit: "Rate limited — the Groq free tier is limited to a few requests/minute; wait and retry.",
  },
  together: {
    auth: "API key missing or invalid — check your key at https://api.together.xyz/settings/api-keys",
    notFound: "Model not found — use a Together model id, e.g. `meta-llama/Llama-3.3-70B-Instruct-Turbo`.",
  },
  openrouter: {
    auth: "API key missing or invalid — check your key at https://openrouter.ai/keys",
    notFound: "Model not found — use an OpenRouter model id, e.g. `openai/gpt-4o-mini`.",
  },
  lmstudio: {
    network: "Could not reach LM Studio — is the local server started (default http://localhost:1234)?",
    notFound: "Model not found — load the model in LM Studio and use its server model id.",
  },
  generic: {
    network: "Could not reach the server — verify the base URL and that the endpoint is running.",
    timeout: "The request timed out — raise the timeout or use a faster model.",
  },
};

export function hintFor(kind: LLMErrorKind, provider: LLMProvider): string {
  return PROVIDER_HINTS[provider]?.[kind] ?? GENERIC_HINTS[kind];
}
