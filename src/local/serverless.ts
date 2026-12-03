import { runLocal, loadLocalEngine } from "./ffmpeg";

export interface ServerlessPart {
  itag: number;
  kind: "video" | "audio" | "muxed";
  mime: string;
  codec: string;
  size: number | null;
  height: number | null;
  fps: number | null;
}

export interface ServerlessPlan {
  videoId: string;
  title: string;
  uploader: string;
  duration: number;
  output: string;
  parts: ServerlessPart[];
}

export interface ServerlessOptions {
  base: string;
  mode: "auto" | "audio" | "mute";
  format?: string;
  bitrate?: string;
  mobile?: boolean;
  startTime?: string;
  endTime?: string;
  signal: AbortSignal;
  onProgress: (info: { pct: number; status: string; speed?: number; eta?: number; loaded?: number; total?: number }) => void;
}

const AUDIO_OUT: Record<string, { ext: string; mime: string; codec: (br: string) => string[] }> = {
  mp3: { ext: "mp3", mime: "audio/mpeg", codec: (br) => ["-c:a", "libmp3lame", "-b:a", br] },
  ogg: { ext: "ogg", mime: "audio/ogg", codec: (br) => ["-c:a", "libvorbis", "-b:a", br] },
  wav: { ext: "wav", mime: "audio/wav", codec: () => ["-c:a", "pcm_s16le", "-ar", "44100"] },
  flac: { ext: "flac", mime: "audio/flac", codec: () => ["-c:a", "flac"] },
  opus: { ext: "opus", mime: "audio/ogg", codec: (br) => ["-c:a", "libopus", "-b:a", br] },
};

async function fetchPart(url: string, size: number | null, signal: AbortSignal, onBytes: (n: number) => void): Promise<Blob> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `stream failed (HTTP ${res.status})`);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(value.length);
  }
  if (size && got < size * 0.98) throw new Error("the stream ended early, try again");
  return new Blob(chunks as BlobPart[]);
}

function trimArgs(start?: string, end?: string): string[] {
  const out: string[] = [];
  if (start && start.trim()) out.push("-ss", start.trim());
  if (end && end.trim()) out.push("-to", end.trim());
  return out;
}

export async function runServerless(plan: ServerlessPlan, opt: ServerlessOptions): Promise<{ blob: Blob; filename: string; height: number | null; fps: number | null }> {
  const total = plan.parts.reduce((n, p) => n + (p.size || 0), 0);
  let loaded = 0;
  const started = Date.now();
  const report = () => {
    const elapsed = (Date.now() - started) / 1000;
    const speed = elapsed > 0.3 ? loaded / elapsed : undefined;
    const pct = total ? Math.min(90, Math.round((loaded / total) * 90)) : 10;
    opt.onProgress({
      pct: Math.max(3, pct),
      status: "downloading",
      loaded,
      total: total || undefined,
      speed,
      eta: speed && total ? (total - loaded) / speed : undefined,
    });
  };
  opt.onProgress({ pct: 3, status: "downloading" });
  const wantsAudioAsIs = (opt.mode === "audio" || opt.mobile) && ["best", "m4a"].includes(opt.mobile ? "m4a" : (opt.format || "mp3").toLowerCase());
  const needsEngine = plan.parts.length > 1 || !!(opt.startTime || opt.endTime) || ((opt.mode === "audio" || opt.mobile) && !wantsAudioAsIs);
  if (needsEngine) void loadLocalEngine().catch(() => undefined);
  const blobs = await Promise.all(
    plan.parts.map((p) =>
      fetchPart(`${opt.base}/sx/stream?v=${plan.videoId}&itag=${p.itag}`, p.size, opt.signal, (n) => {
        loaded += n;
        report();
      })
    )
  );

  const title = plan.title.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() || "youtube video";
  const video = plan.parts.find((p) => p.kind !== "audio");
  const height = video?.height ?? null;
  const fps = video?.fps ?? null;
  const trim = trimArgs(opt.startTime, opt.endTime);
  const step = (status: string) => (pct: number) => opt.onProgress({ pct: Math.min(99, 90 + Math.round(pct / 10)), status: pct >= 99 ? "saving" : status });

  if (opt.mode === "audio" || opt.mobile) {
    const src = blobs[0];
    const srcExt = plan.parts[0].mime.includes("mp4") ? "m4a" : "webm";
    const fmt = opt.mobile ? "m4a" : (opt.format || "mp3").toLowerCase();
    const br = `${parseInt(opt.bitrate || "192", 10) || 192}k`;
    if ((fmt === "best" || fmt === srcExt) && !trim.length) {
      return { blob: new Blob([src], { type: srcExt === "m4a" ? "audio/mp4" : "audio/webm" }), filename: `${title}.${srcExt}`, height: null, fps: null };
    }
    if (fmt === "m4a" || fmt === "best") {
      const blob = await runLocal({
        input: src,
        inputName: `in.${srcExt}`,
        outputName: "out.m4a",
        args: (i, o) => [...trim, "-i", i, "-vn", ...(srcExt === "m4a" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", br]), o],
        mime: "audio/mp4",
        onProgress: step("finishing"),
        signal: opt.signal,
      });
      return { blob, filename: `${title}.m4a`, height: null, fps: null };
    }
    const spec = AUDIO_OUT[fmt] || AUDIO_OUT.mp3;
    const blob = await runLocal({
      input: src,
      inputName: `in.${srcExt}`,
      outputName: `out.${spec.ext}`,
      args: (i, o) => [...trim, "-i", i, "-vn", ...spec.codec(br), o],
      mime: spec.mime,
      onProgress: step("converting"),
      signal: opt.signal,
    });
    return { blob, filename: `${title}.${spec.ext}`, height: null, fps: null };
  }

  if (blobs.length === 1 && !trim.length) {
    return { blob: new Blob([blobs[0]], { type: "video/mp4" }), filename: `${title}.mp4`, height, fps };
  }

  const vExt = (plan.parts[0].mime.split("/")[1] || "mp4").replace("x-", "");
  if (blobs.length === 1) {
    const blob = await runLocal({
      input: blobs[0],
      inputName: `in.${vExt}`,
      outputName: "out.mp4",
      args: (i, o) => [...trim, "-i", i, "-c", "copy", ...(opt.mode === "mute" ? ["-an"] : []), "-movflags", "+faststart", o],
      mime: "video/mp4",
      onProgress: step("finishing"),
      signal: opt.signal,
    });
    return { blob, filename: `${title}.mp4`, height, fps };
  }

  const aExt = plan.parts[1].mime.includes("mp4") ? "m4a" : "webm";
  const blob = await runLocal({
    input: blobs[0],
    inputName: `v.${vExt}`,
    outputName: "out.mp4",
    extras: [{ name: `a.${aExt}`, data: blobs[1] }],
    args: (i, o, x) => [...trim, "-i", i, ...trim, "-i", x[`a.${aExt}`], "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", o],
    mime: "video/mp4",
    onProgress: step("merging"),
    signal: opt.signal,
  });
  return { blob, filename: `${title}.mp4`, height, fps };
}
