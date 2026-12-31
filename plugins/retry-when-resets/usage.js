import { vendors } from "../../herdr-usage/agent-usage/vendors.mjs";

// The dashboard can fall back to other CLI accounts. Here only pi's selected
// model can supply auth, and only its own provider can receive it.
const endpoints = new Map([
  ["minimax", "https://api.minimax.io/v1/token_plan/remains"],
  ["minimax-cn", "https://api.minimaxi.com/v1/token_plan/remains"],
  ["opencode-go", vendors["opencode-go"].limits.url],
  ["openai-codex", vendors.codex.limits.url],
]);

function matchesRoute(model, baseUrl) {
  const endpoint = endpoints.get(model.provider);
  if (!endpoint || !URL.canParse(baseUrl)) return false;
  const url = new URL(baseUrl);
  if (url.origin !== new URL(endpoint).origin) return false;
  if (model.provider === "openai-codex") return /^\/backend-api(\/|$)/.test(url.pathname);
  if (model.provider === "opencode-go") return /^\/(inference|zen)\/go(\/|$)/.test(url.pathname);
  return true;
}

export function supportsPlan(model, registry) {
  if (!matchesRoute(model, model.baseUrl)) return false;
  if (model.provider === "openai-codex")
    return model.api === "openai-codex-responses" && registry.isUsingOAuth(model);
  return model.provider === "opencode-go" || !model.type || model.type === "chat";
}

export async function fetchUsage(model, registry, signal) {
  const auth = await registry.getApiKeyAndHeaders(model);
  if (signal.aborted || !auth.ok || !auth.apiKey || !matchesRoute(model, auth.baseUrl ?? model.baseUrl)) return;
  const headers = { Authorization: `Bearer ${auth.apiKey}` };
  if (model.provider === "openai-codex") {
    // Match pi-ai's Codex request. The account claim comes from this bearer.
    const parts = auth.apiKey.split(".");
    if (parts.length !== 3) return;
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    const account = claims?.["https://api.openai.com/auth"]?.chatgpt_account_id;
    if (typeof account !== "string" || !account.trim()) return;
    headers["ChatGPT-Account-Id"] = account;
  }
  for (const [key, value] of Object.entries(auth.headers ?? {})) {
    if (/^authorization$/i.test(key) && value !== headers.Authorization) return;
    if (/^(x-api-key|x-goog-api-key)$/i.test(key) && value !== auth.apiKey) return;
    if (/^chatgpt-account-id$/i.test(key) && value !== headers["ChatGPT-Account-Id"]) return;
  }
  const response = await fetch(endpoints.get(model.provider), {
    headers, redirect: "error", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (response.ok) return response.json();
}
