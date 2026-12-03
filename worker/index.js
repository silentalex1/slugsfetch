import { Container } from "@cloudflare/containers";

export class SlugfetchApi extends Container {
  defaultPort = 8080;
  sleepAfter = "15m";
  enableInternet = true;
  pingEndpoint = "/api/health";
  envVars = {
    SLUGFETCH_HOST: "0.0.0.0",
    SLUGFETCH_PORT: "8080",
    NODE_ENV: "production",
  };
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, X-Request-Id, X-Account-Token, Stripe-Signature",
  "Access-Control-Expose-Headers": "X-Request-Id, X-Slugfetch-Engine",
};

const ENGINE_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]);
const ENGINE_TIMEOUT_MS = 8000;

function jsonError(status, error, extra = {}) {
  return new Response(JSON.stringify({ ok: false, error, ...extra }), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function withCors(res, engine) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  out.headers.set("X-Slugfetch-Engine", engine);
  return out;
}

function isStreaming(request) {
  return request.method === "POST" && new URL(request.url).pathname === "/api/remux";
}

async function viaRemoteEngine(request, env, origin, body) {
  const engine = String(env.SLUGFETCH_ENGINE_URL || "").trim().replace(/\/$/, "");
  if (!engine) return null;
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, engine);
  const headers = new Headers(request.headers);
  headers.set("X-Slugfetch-Origin", origin);
  const init = { method: request.method, headers, redirect: "manual" };
  if (body !== null) init.body = body;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ENGINE_TIMEOUT_MS);
  try {
    const res = await fetch(target, { ...init, signal: ctrl.signal });
    clearTimeout(timer);
    if (ENGINE_DOWN.has(res.status)) return null;
    const type = res.headers.get("Content-Type") || "";
    if (url.pathname === "/api/health" && !type.includes("application/json")) return null;
    return withCors(res, "remote");
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function viaContainer(request, env, origin, body) {
  if (!env.SLUGFETCH_API) return null;
  const container = env.SLUGFETCH_API.getByName("api");
  await container.startAndWaitForPorts({
    startOptions: {
      envVars: {
        SLUGFETCH_HOST: "0.0.0.0",
        SLUGFETCH_PORT: "8080",
        SLUGFETCH_PUBLIC_URL: origin,
        SLUGFETCH_CURRENCY: env.SLUGFETCH_CURRENCY || "usd",
        STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY || "",
        STRIPE_WEBHOOK_SECRET: env.STRIPE_WEBHOOK_SECRET || "",
        NODE_ENV: "production",
      },
    },
  });
  const forwarded = new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: body === null ? undefined : body,
    redirect: "manual",
  });
  const res = await container.fetch(forwarded);
  return withCors(res, "container");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith("/api")) {
      return new Response("Not found", { status: 404 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    const origin = env.SLUGFETCH_PUBLIC_URL || url.origin;
    const hasBody = request.method !== "GET" && request.method !== "HEAD";

    if (isStreaming(request)) {
      if (String(env.SLUGFETCH_ENGINE_URL || "").trim()) {
        const streamed = await viaRemoteEngine(request, env, origin, request.body);
        if (streamed) return streamed;
        return jsonError(503, "the download engine is offline right now", { reason: "engine_offline" });
      }
      try {
        const direct = await viaContainer(request, env, origin, request.body);
        if (direct) return direct;
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        return jsonError(503, "the download engine is starting up or unavailable, try again shortly", {
          reason: "engine_offline",
          detail: detail.slice(0, 300),
        });
      }
    }

    const body = hasBody ? await request.arrayBuffer() : null;

    const remote = await viaRemoteEngine(request, env, origin, body);
    if (remote) return remote;

    try {
      const res = await viaContainer(request, env, origin, body);
      if (res) return res;
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      return jsonError(503, "the download engine is starting up or unavailable, try again shortly", {
        reason: "engine_offline",
        detail: detail.slice(0, 300),
      });
    }

    return jsonError(503, "the download engine is offline right now", { reason: "engine_offline" });
  },
};
