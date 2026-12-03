import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

const CORE_BASE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

let instance: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;
let busy: Promise<unknown> = Promise.resolve();

export type LocalProgress = (pct: number, status: string) => void;

export function localEngineSupported(): boolean {
  return typeof WebAssembly === "object" && typeof Worker === "function";
}

export async function loadLocalEngine(onProgress?: LocalProgress): Promise<FFmpeg> {
  if (instance) return instance;
  if (loading) return loading;
  loading = (async () => {
    onProgress?.(1, "loading local engine");
    const ff = new FFmpeg();
    const [coreURL, wasmURL] = await Promise.all([
      toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
      toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
    ]);
    await ff.load({ coreURL, wasmURL });
    instance = ff;
    return ff;
  })();
  try {
    return await loading;
  } catch (e) {
    loading = null;
    throw e instanceof Error ? new Error(`could not load the local engine: ${e.message}`) : e;
  }
}

function extOf(name: string, fallback: string) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m ? m[1].toLowerCase() : fallback;
}

export interface LocalJob {
  input: File | Blob;
  inputName: string;
  outputName: string;
  args: (inName: string, outName: string, extra: Record<string, string>) => string[];
  extras?: { name: string; data: File | Blob }[];
  mime: string;
  onProgress?: LocalProgress;
  signal?: AbortSignal;
}

export async function runLocal(job: LocalJob): Promise<Blob> {
  const run = async () => {
    const ff = await loadLocalEngine(job.onProgress);
    const id = Math.random().toString(36).slice(2, 8);
    const inName = `in_${id}.${extOf(job.inputName, "bin")}`;
    const outName = `out_${id}.${extOf(job.outputName, "bin")}`;
    const extraNames: Record<string, string> = {};
    const onProg = ({ progress }: { progress: number }) => {
      const pct = Math.max(5, Math.min(99, Math.round(progress * 100)));
      job.onProgress?.(pct, "processing locally");
    };
    const onAbort = () => ff.terminate();
    ff.on("progress", onProg);
    job.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      job.onProgress?.(3, "reading file");
      await ff.writeFile(inName, await fetchFile(job.input));
      for (const ex of job.extras || []) {
        const n = `x_${id}_${ex.name}`;
        extraNames[ex.name] = n;
        await ff.writeFile(n, await fetchFile(ex.data));
      }
      const code = await ff.exec(job.args(inName, outName, extraNames));
      if (job.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (code !== 0) throw new Error("the local engine could not process this file");
      const data = await ff.readFile(outName);
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
      job.onProgress?.(100, "done");
      return new Blob([bytes], { type: job.mime });
    } finally {
      ff.off("progress", onProg);
      job.signal?.removeEventListener("abort", onAbort);
      if (job.signal?.aborted) {
        instance = null;
        loading = null;
      } else {
        await ff.deleteFile(inName).catch(() => undefined);
        await ff.deleteFile(outName).catch(() => undefined);
        for (const n of Object.values(extraNames)) await ff.deleteFile(n).catch(() => undefined);
      }
    }
  };
  const next = busy.then(run, run);
  busy = next.catch(() => undefined);
  return next;
}

export const LOCAL_TARGETS: Record<string, { mime: string; args: (i: string, o: string, br: string) => string[] }> = {
  mp4: { mime: "video/mp4", args: (i, o) => ["-i", i, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", o] },
  webm: { mime: "video/webm", args: (i, o) => ["-i", i, "-c:v", "libvpx", "-b:v", "1500k", "-deadline", "realtime", "-cpu-used", "8", "-c:a", "libvorbis", "-b:a", "160k", o] },
  mkv: { mime: "video/x-matroska", args: (i, o) => ["-i", i, "-map", "0", "-c", "copy", o] },
  mp3: { mime: "audio/mpeg", args: (i, o, br) => ["-i", i, "-vn", "-c:a", "libmp3lame", "-b:a", br, o] },
  wav: { mime: "audio/wav", args: (i, o) => ["-i", i, "-vn", "-c:a", "pcm_s16le", "-ar", "44100", o] },
  m4a: { mime: "audio/mp4", args: (i, o, br) => ["-i", i, "-vn", "-c:a", "aac", "-b:a", br, o] },
  ogg: { mime: "audio/ogg", args: (i, o, br) => ["-i", i, "-vn", "-c:a", "libvorbis", "-b:a", br, o] },
  flac: { mime: "audio/flac", args: (i, o) => ["-i", i, "-vn", "-c:a", "flac", o] },
};

export async function convertLocally(
  file: File | Blob,
  name: string,
  target: string,
  bitrateKbps: number,
  onProgress?: LocalProgress,
  signal?: AbortSignal
): Promise<{ blob: Blob; filename: string }> {
  const spec = LOCAL_TARGETS[target];
  if (!spec) throw new Error(`the local engine can't make .${target} files`);
  const base = name.replace(/\.[^.]+$/, "") || "converted";
  const filename = `${base}.${target}`;
  const br = `${Math.max(32, Math.min(320, bitrateKbps || 192))}k`;
  const blob = await runLocal({
    input: file,
    inputName: name,
    outputName: filename,
    args: (i, o) => spec.args(i, o, br),
    mime: spec.mime,
    onProgress,
    signal,
  });
  return { blob, filename };
}
