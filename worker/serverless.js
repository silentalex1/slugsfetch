const CLIENTS = [
  {
    name: "IOS",
    id: "5",
    ua: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    client: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" },
  },
  {
    name: "ANDROID_VR",
    id: "28",
    ua: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    client: { clientName: "ANDROID_VR", clientVersion: "1.65.10", deviceMake: "Oculus", deviceModel: "Quest 3", androidSdkVersion: 32, osName: "Android", osVersion: "12L" },
  },
];

const CHUNK = 8 * 1024 * 1024;
const PRESETS = [1000, 1500, 3000];
const CURRENCIES = new Set(["usd", "eur", "gbp", "cad", "aud"]);

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, X-Request-Id, X-Account-Token, Stripe-Signature",
  "Access-Control-Expose-Headers": "X-Request-Id, X-Slugfetch-Engine, Content-Length",
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Slugfetch-Engine": "serverless" },
  });
}

export function youtubeId(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/i.test(u.hostname)) return null;
    if (/youtu\.be$/i.test(u.hostname)) {
      const id = u.pathname.slice(1, 12);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    const v = u.searchParams.get("v");
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

async function player(id) {
  let reason = "youtube didn't return this video";
  for (const c of CLIENTS) {
    try {
      const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": c.ua,
          "X-YouTube-Client-Name": c.id,
          "X-YouTube-Client-Version": c.client.clientVersion,
          Origin: "https://www.youtube.com",
        },
        body: JSON.stringify({
          videoId: id,
          context: { client: { ...c.client, hl: "en", gl: "US" } },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      });
      if (!res.ok) {
        reason = `youtube answered with HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      const status = data?.playabilityStatus?.status;
      const formats = [...(data?.streamingData?.formats || []), ...(data?.streamingData?.adaptiveFormats || [])].filter((f) => f.url);
      if (status === "OK" && formats.length) return { data, formats, ua: c.ua };
      reason = data?.playabilityStatus?.reason || reason;
    } catch (e) {
      reason = e instanceof Error ? e.message : reason;
    }
  }
  const friendly = /sign in|bot/i.test(reason)
    ? "youtube asked for a sign-in check on this one, try again in a moment"
    : /private/i.test(reason)
      ? "this is private or needs a login on that platform"
      : /unavailable|removed|terminated/i.test(reason)
        ? "that post is gone or was taken down"
        : reason;
  const err = new Error(friendly);
  err.status = 422;
  throw err;
}

function codecOf(f) {
  return String(f.mimeType || "");
}

function heightCap(q) {
  const v = String(q || "1080p").toLowerCase();
  if (v === "8k" || v === "best") return 4320;
  if (v === "4k") return 2160;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 1080;
}

function pickAudio(formats) {
  const audio = formats.filter((f) => codecOf(f).startsWith("audio/"));
  const m4a = audio.filter((f) => codecOf(f).includes("mp4a")).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  if (m4a.length) return m4a[0];
  return audio.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] || null;
}

function pickVideo(formats, cap) {
  const video = formats.filter((f) => codecOf(f).startsWith("video/") && !(f.audioQuality || f.audioChannels));
  const fit = video.filter((f) => (f.height || 0) <= cap);
  const pool = fit.length ? fit : video;
  const score = (f) => {
    const c = codecOf(f);
    const pref = c.includes("avc1") ? 3 : c.includes("av01") ? 2 : c.includes("vp9") || c.includes("vp09") ? 1 : 0;
    return (f.height || 0) * 10 + (f.fps || 30) / 10 + pref;
  };
  return pool.sort((a, b) => score(b) - score(a))[0] || null;
}

function partOf(f, kind) {
  return {
    itag: f.itag,
    kind,
    mime: codecOf(f).split(";")[0],
    codec: (codecOf(f).match(/codecs="([^"]+)"/) || [])[1] || "",
    size: Number(f.contentLength) || null,
    height: f.height || null,
    fps: f.fps || null,
  };
}

export function planFor(formats, mode, quality) {
  const cap = heightCap(quality);
  if (mode === "audio") {
    const a = pickAudio(formats);
    if (!a) return null;
    return { output: a.mimeType.includes("mp4") ? "m4a" : "webm", parts: [partOf(a, "audio")] };
  }
  const v = pickVideo(formats, cap);
  if (mode === "mute") return v ? { output: "mp4", parts: [partOf(v, "video")] } : null;
  const progressive = formats.filter((f) => codecOf(f).startsWith("video/mp4") && f.audioQuality).sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (progressive && (!v || (progressive.height || 0) >= Math.min(cap, v.height || 0))) {
    return { output: "mp4", parts: [partOf(progressive, "muxed")] };
  }
  const a = pickAudio(formats);
  if (!v || !a) return progressive ? { output: "mp4", parts: [partOf(progressive, "muxed")] } : null;
  return { output: "mp4", parts: [partOf(v, "video"), partOf(a, "audio")] };
}

function details(data) {
  const d = data?.videoDetails || {};
  const thumbs = d.thumbnail?.thumbnails || [];
  return {
    title: String(d.title || "youtube video").slice(0, 300),
    uploader: String(d.author || "").slice(0, 120),
    duration: Number(d.lengthSeconds) || 0,
    thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : "",
    description: String(d.shortDescription || ""),
  };
}

export function chaptersFrom(description, duration) {
  const marks = [];
  for (const line of String(description || "").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-•▶]\s*)?\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*[-–—:|]?\s*(.+)$/);
    if (!m) continue;
    const start = m[1].split(":").reduce((acc, p) => acc * 60 + Number(p), 0);
    marks.push({ start, title: m[2].trim().slice(0, 120) });
  }
  if (marks.length < 2 || marks[0].start !== 0) return [];
  const out = [];
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].start : duration;
    if (end > marks[i].start) out.push({ title: marks[i].title, start: marks[i].start, end });
  }
  return out.slice(0, 200);
}

function encodeToken(obj) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function streamFormat(f, ua, total) {
  let offset = 0;
  let next = null;
  const grab = (start) => {
    const end = total ? Math.min(total - 1, start + CHUNK - 1) : start + CHUNK - 1;
    return fetch(`${f.url}&range=${start}-${end}`, { headers: { "User-Agent": ua } }).then((r) => {
      if (!r.ok && r.status !== 206) throw new Error(`stream chunk failed (HTTP ${r.status})`);
      return r;
    });
  };
  let reader = null;
  return new ReadableStream({
    async pull(controller) {
      try {
        while (true) {
          if (!reader) {
            if (total && offset >= total) {
              controller.close();
              return;
            }
            const current = next || grab(offset);
            const res = await current;
            const after = offset + CHUNK;
            next = !total || after < total ? grab(after) : null;
            reader = res.body.getReader();
          }
          const { done, value } = await reader.read();
          if (done) {
            reader = null;
            offset += CHUNK;
            if (!total) {
              controller.close();
              return;
            }
            continue;
          }
          controller.enqueue(value);
          return;
        }
      } catch (e) {
        controller.error(e);
      }
    },
    cancel() {
      reader?.cancel().catch(() => undefined);
    },
  });
}

function vttToSrt(vtt) {
  const blocks = String(vtt).replace(/\r/g, "").split(/\n\n+/).filter((b) => /-->/.test(b));
  return blocks
    .map((b, i) => {
      const lines = b.split("\n").filter((l) => !/^(WEBVTT|NOTE|STYLE|REGION)/.test(l));
      const ti = lines.findIndex((l) => l.includes("-->"));
      const time = lines[ti]
        .replace(/\s+(align|position|line|size|region):\S+/g, "")
        .replace(/(\d\d:\d\d)\.(\d\d\d)/g, "$1,$2")
        .replace(/^(\d\d:\d\d,\d\d\d)/, "00:$1")
        .replace(/--> (\d\d:\d\d,\d\d\d)$/, "--> 00:$1");
      const text = lines.slice(ti + 1).join("\n").replace(/<[^>]+>/g, "").trim();
      return `${i + 1}\n${time}\n${text}`;
    })
    .join("\n\n");
}

function srtToText(srt) {
  const seen = new Set();
  const out = [];
  for (const block of srt.replace(/\r/g, "").split(/\n\n+/)) {
    for (const raw of block.split("\n")) {
      if (!raw.trim() || /^\d+$/.test(raw.trim()) || /-->/.test(raw)) continue;
      const line = raw.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!line || seen.has(line)) continue;
      seen.add(line);
      out.push(line);
    }
  }
  return out.join("\n");
}

function stripeKey(env) {
  const raw = String(env.STRIPE_SECRET_KEY || "").trim();
  return /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(raw) ? raw : null;
}

function paymentsStatus(env, origin) {
  const key = stripeKey(env);
  const mode = key ? (key.includes("_live_") ? "live" : "test") : null;
  const warnings = [];
  if (mode === "live" && !origin.startsWith("https://")) warnings.push("the site needs to be served over https for live payments");
  const cur = String(env.SLUGFETCH_CURRENCY || "usd").toLowerCase();
  return {
    configured: !!key,
    mode,
    live: mode === "live",
    ready: !!key && warnings.length === 0,
    warnings,
    currency: CURRENCIES.has(cur) ? cur : "usd",
    presets: PRESETS,
    webhook: !!String(env.STRIPE_WEBHOOK_SECRET || "").trim(),
  };
}

async function stripe(env, method, path, params) {
  const key = stripeKey(env);
  const body = params ? new URLSearchParams(params).toString() : undefined;
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded", "Stripe-Version": "2025-08-27.basil" },
    body,
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data?.error?.message || `stripe error (HTTP ${res.status})`);
    err.status = res.status >= 500 ? 502 : 400;
    throw err;
  }
  return data;
}

async function verifyStripeSignature(payload, header, secret) {
  const parts = Object.fromEntries(
    String(header || "")
      .split(",")
      .map((p) => p.split("="))
      .filter((p) => p.length === 2)
  );
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 600) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${payload}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === parts.v1;
}

async function donateRoutes(request, env, url, origin) {
  const path = url.pathname.replace(/\/+$/, "");
  if (request.method === "GET" && path === "/api/donate/config") {
    return json(200, { ok: true, ...paymentsStatus(env, origin) });
  }
  if (!stripeKey(env)) return json(503, { ok: false, error: "payments are not configured on this server yet" });

  if (request.method === "POST" && path === "/api/donate/session") {
    const body = await request.json().catch(() => ({}));
    const amount = Math.round(Number(body.amount));
    if (!Number.isFinite(amount) || amount < 100 || amount > 999999) return json(400, { ok: false, error: "pick an amount between 1 and 9,999" });
    const status = paymentsStatus(env, origin);
    const cur = CURRENCIES.has(String(body.currency || "").toLowerCase()) ? String(body.currency).toLowerCase() : status.currency;
    const sub = !!body.recurring;
    const params = {
      mode: sub ? "subscription" : "payment",
      "payment_method_types[0]": "card",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": cur,
      "line_items[0][price_data][unit_amount]": String(amount),
      "line_items[0][price_data][product_data][name]": sub ? "slugfetch monthly support" : "slugfetch donation",
      success_url: `${origin}/donate?status=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/donate?status=cancelled`,
      "metadata[source]": "slugfetch",
      "metadata[kind]": sub ? "monthly" : "one-time",
      "metadata[account]": String(body.account || "").slice(0, 48),
      "custom_text[submit][message]": sub ? "thank you for backing slugfetch every month. cancel any time." : "thank you for keeping slugfetch free, fast and ad free.",
    };
    if (sub) params["line_items[0][price_data][recurring][interval]"] = "month";
    else params.submit_type = "donate";
    try {
      const s = await stripe(env, "POST", "/checkout/sessions", params);
      return json(200, { ok: true, id: s.id, url: s.url, amount, currency: cur, recurring: sub, premium: amount > 500 });
    } catch (e) {
      return json(e.status || 502, { ok: false, error: e.message });
    }
  }

  const m = path.match(/^\/api\/donate\/session\/(cs_[A-Za-z0-9_]{10,200})$/);
  if (request.method === "GET" && m) {
    try {
      const s = await stripe(env, "GET", `/checkout/sessions/${m[1]}`);
      const paid = (s.payment_status === "paid" || s.payment_status === "no_payment_required") && s.status === "complete";
      return json(200, {
        ok: true,
        paid,
        status: s.status,
        paymentStatus: s.payment_status,
        amount: s.amount_total,
        currency: s.currency,
        recurring: s.mode === "subscription",
        email: s.customer_details?.email || null,
        account: s.metadata?.account || null,
        premium: Number(s.amount_total) > 500,
        unlocked: null,
      });
    } catch (e) {
      return json(e.status || 502, { ok: false, error: e.message });
    }
  }

  if (request.method === "POST" && path === "/api/donate/webhook") {
    const secret = String(env.STRIPE_WEBHOOK_SECRET || "").trim();
    if (!secret) return json(503, { ok: false, error: "webhooks are not configured" });
    const payload = await request.text();
    const ok = await verifyStripeSignature(payload, request.headers.get("Stripe-Signature"), secret);
    if (!ok) return json(400, { ok: false, error: "bad signature" });
    let type = "";
    try {
      type = JSON.parse(payload).type || "";
    } catch {
      type = "";
    }
    return json(200, { received: true, type });
  }
  return null;
}

export async function serverless(request, env) {
  const url = new URL(request.url);
  const origin = String(env.SLUGFETCH_PUBLIC_URL || url.origin).replace(/\/$/, "");
  const path = url.pathname.replace(/\/+$/, "") || "/";

  try {
    if (request.method === "GET" && (path === "/api/health" || path === "/api")) {
      return json(200, {
        ok: true,
        service: "slugfetch-serverless",
        serverless: true,
        ytdlp: false,
        ffmpeg: false,
        cookies: false,
        active: 0,
        queued: 0,
        payments: paymentsStatus(env, origin),
      });
    }

    if (path.startsWith("/api/donate")) {
      const r = await donateRoutes(request, env, url, origin);
      if (r) return r;
    }

    if (request.method === "POST" && (path === "/api/jobs" || path === "/api")) {
      const body = await request.json().catch(() => ({}));
      const id = youtubeId(body.url);
      if (!id) {
        return json(422, {
          ok: false,
          reason: "needs_engine",
          error: "while the full engine is offline only youtube links work. this site needs the full engine",
        });
      }
      const { data, formats } = await player(id);
      const mode = body.mobile ? "audio" : body.mode === "audio" || body.mode === "mute" ? body.mode : "auto";
      const plan = planFor(formats, mode, body.quality);
      if (!plan) return json(422, { ok: false, error: "no downloadable formats were found for this video" });
      const info = details(data);
      return json(201, {
        ok: true,
        id: `sx_${encodeToken({ v: id, p: plan.parts.map((p) => p.itag) })}`,
        status: "done",
        progress: 100,
        serverless: {
          videoId: id,
          title: info.title,
          uploader: info.uploader,
          duration: info.duration,
          output: plan.output,
          parts: plan.parts,
        },
      });
    }

    if (request.method === "GET" && path.startsWith("/api/jobs/sx_")) {
      return json(200, { ok: true, status: "done", progress: 100, statusText: "done" });
    }

    if (request.method === "GET" && path === "/api/sx/stream") {
      const id = url.searchParams.get("v") || "";
      const itag = Number(url.searchParams.get("itag"));
      if (!/^[A-Za-z0-9_-]{11}$/.test(id) || !Number.isFinite(itag)) return json(400, { ok: false, error: "bad stream request" });
      const { formats, ua } = await player(id);
      const f = formats.find((x) => x.itag === itag);
      if (!f) return json(404, { ok: false, error: "that stream is no longer offered, run the download again" });
      const total = Number(f.contentLength) || 0;
      const headers = {
        ...CORS,
        "Content-Type": codecOf(f).split(";")[0] || "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Slugfetch-Engine": "serverless",
      };
      if (!total) {
        const whole = await fetch(f.url, { headers: { "User-Agent": ua } });
        if (!whole.ok) return json(502, { ok: false, error: `stream failed (HTTP ${whole.status})` });
        return new Response(whole.body, { status: 200, headers });
      }
      headers["Content-Length"] = String(total);
      return new Response(streamFormat(f, ua, total), { status: 200, headers });
    }

    if (request.method === "GET" && path === "/api/info") {
      const id = youtubeId(url.searchParams.get("url"));
      if (!id) return json(422, { ok: false, error: "chapters for this site need the full engine" });
      const { data } = await player(id);
      const info = details(data);
      const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
      return json(200, {
        ok: true,
        title: info.title,
        uploader: info.uploader,
        duration: info.duration,
        thumbnail: info.thumbnail,
        chapters: chaptersFrom(info.description, info.duration),
        subtitles: tracks.filter((t) => t.kind !== "asr").map((t) => t.languageCode),
        autoCaptions: tracks.filter((t) => t.kind === "asr").map((t) => t.languageCode),
      });
    }

    if (request.method === "GET" && path === "/api/subs") {
      const id = youtubeId(url.searchParams.get("url"));
      if (!id) return json(422, { ok: false, error: "subtitles for this site need the full engine" });
      const lang = String(url.searchParams.get("lang") || "en").replace(/[^a-zA-Z-]/g, "") || "en";
      const format = ["srt", "vtt", "txt"].includes(url.searchParams.get("format")) ? url.searchParams.get("format") : "srt";
      const name = String(url.searchParams.get("name") || "subtitles").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 150) || "subtitles";
      const { data } = await player(id);
      const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
      const want = lang === "none" ? "en" : lang;
      const track =
        tracks.find((t) => t.languageCode === want && t.kind !== "asr") ||
        tracks.find((t) => t.languageCode === want) ||
        tracks.find((t) => String(t.languageCode).startsWith(want));
      if (!track) return json(422, { ok: false, error: "no subtitles were found for that language" });
      const res = await fetch(`${track.baseUrl}&fmt=vtt`);
      const vtt = res.ok ? await res.text() : "";
      if (!vtt.includes("-->")) return json(422, { ok: false, error: "youtube didn't hand over those subtitles, try again shortly" });
      const srt = vttToSrt(vtt);
      const out =
        format === "vtt"
          ? { text: vtt, ext: "vtt", mime: "text/vtt; charset=utf-8" }
          : format === "txt"
            ? { text: srtToText(srt), ext: "txt", mime: "text/plain; charset=utf-8" }
            : { text: srt, ext: "srt", mime: "application/x-subrip; charset=utf-8" };
      return new Response(out.text, {
        status: 200,
        headers: {
          ...CORS,
          "Content-Type": out.mime,
          "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}.${out.ext}"`,
          "Cache-Control": "no-store",
          "X-Slugfetch-Engine": "serverless",
        },
      });
    }

    return json(503, {
      ok: false,
      reason: "needs_engine",
      error: "this part of slugfetch needs the full engine, which is offline right now",
    });
  } catch (e) {
    return json(e?.status || 502, { ok: false, error: e instanceof Error ? e.message : "something went wrong" });
  }
}
