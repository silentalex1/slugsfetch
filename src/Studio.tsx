import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn, Toggle } from "./ui";
import { runLocal, localEngineSupported } from "./local/ffmpeg";
import { decodeAudio, sliceLoop, encodeWav, saveBlob, audioContext } from "./local/audio";
import { stripExt, extOf } from "./local/naming";
import { loadScratch, saveScratch } from "./local/scratch";
import { formatBytes } from "./api";

export interface LibraryItem {
  id: string;
  name: string;
  group: "session" | "history";
  detail?: string;
  load: () => Promise<Blob>;
}

export interface IncomingTrack {
  key: string;
  blob: Blob;
  name: string;
}

interface Source {
  blob: Blob;
  name: string;
}

type Tool = "boot" | "loop" | "split" | "tags";
type BootId = "windows" | "mac" | "android" | "iphone" | "game" | "discord";

const TOOLS: { id: Tool; label: string }[] = [
  { id: "boot", label: "boot & alert" },
  { id: "loop", label: "loop & seam" },
  { id: "split", label: "vocal split" },
  { id: "tags", label: "tags & cover" },
];

const BOOT: Record<BootId, { label: string; note: string; ext: string; mime: string; kbps: number | null; max: number; codec: (rate: number) => string[] }> = {
  windows: { label: "Windows sound", note: ".wav · 16-bit", ext: "wav", mime: "audio/wav", kbps: null, max: 0, codec: (r) => ["-c:a", "pcm_s16le", "-ar", String(r)] },
  mac: { label: "macOS alert", note: ".aiff", ext: "aiff", mime: "audio/aiff", kbps: null, max: 0, codec: (r) => ["-c:a", "pcm_s16be", "-ar", String(r)] },
  android: { label: "Android", note: ".ogg notification", ext: "ogg", mime: "audio/ogg", kbps: 160, max: 0, codec: (r) => ["-c:a", "libvorbis", "-q:a", "6", "-ar", String(r)] },
  iphone: { label: "iPhone ringtone", note: ".m4r · 30 s", ext: "m4r", mime: "audio/mp4", kbps: 256, max: 30, codec: () => ["-c:a", "aac", "-b:a", "256k", "-ar", "44100", "-f", "ipod"] },
  game: { label: "game / mod", note: ".ogg mono", ext: "ogg", mime: "audio/ogg", kbps: 112, max: 0, codec: (r) => ["-c:a", "libvorbis", "-q:a", "5", "-ar", String(r), "-ac", "1"] },
  discord: { label: "Discord", note: ".mp3 · 5 s", ext: "mp3", mime: "audio/mpeg", kbps: 192, max: 5, codec: (r) => ["-c:a", "libmp3lame", "-b:a", "192k", "-ar", String(r)] },
};

interface Params {
  boot: BootId;
  normalize: boolean;
  trim: boolean;
  fadeIn: number;
  fadeOut: number;
  maxLen: number;
  xfade: number;
  split: "instrumental" | "vocals";
  splitFmt: "mp3" | "wav";
  tagFmt: "mp3" | "m4a" | "flac";
  title: string;
  artist: string;
  album: string;
  year: string;
}

const DEFAULT_PARAMS: Params = {
  boot: "windows",
  normalize: true,
  trim: true,
  fadeIn: 15,
  fadeOut: 120,
  maxLen: 0,
  xfade: 40,
  split: "instrumental",
  splitFmt: "mp3",
  tagFmt: "mp3",
  title: "",
  artist: "",
  album: "",
  year: "",
};

function clock(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const t = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${t}`;
}

async function toJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("that image could not be read"));
      i.src = url;
    });
    const size = Math.min(1000, Math.max(img.width, img.height));
    const scale = size / Math.max(img.width, img.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not prepare the cover"))), "image/jpeg", 0.9)
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function bootFilters(p: Params, cap: number) {
  const f: string[] = [];
  if (p.trim) {
    const sr = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.02";
    f.push(sr, "areverse", sr, "areverse");
  }
  if (cap > 0) f.push(`atrim=0:${cap}`, "asetpts=PTS-STARTPTS");
  if (p.normalize) f.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  if (p.fadeIn > 0) f.push(`afade=t=in:st=0:d=${(p.fadeIn / 1000).toFixed(3)}`);
  if (p.fadeOut > 0) f.push("areverse", `afade=t=in:st=0:d=${(p.fadeOut / 1000).toFixed(3)}`, "areverse");
  return f;
}

const SPLIT_GRAPH = {
  instrumental: ["-filter_complex", "[0:a]aformat=channel_layouts=stereo,asplit=2[a][b];[a]pan=stereo|c0=c0-c1|c1=c1-c0[side];[b]lowpass=f=140,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1[low];[side][low]amix=inputs=2:normalize=0[out]", "-map", "[out]"],
  vocals: ["-af", "aformat=channel_layouts=stereo,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,highpass=f=180,lowpass=f=6500,equalizer=f=2500:t=q:w=1:g=4"],
};

export default function Studio({
  library,
  toast,
  onUseClip,
  incoming,
  sampleRate,
  restore,
  onIncomingUsed,
}: {
  library: LibraryItem[];
  toast: (t: string) => void;
  onUseClip: (start: string, end: string) => void;
  incoming: IncomingTrack | null;
  sampleRate: number;
  restore: boolean;
  onIncomingUsed: () => void;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [decodeError, setDecodeError] = useState("");
  const [inT, setInT] = useState(0);
  const [outT, setOutT] = useState(0);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>("boot");
  const [p, setP] = useState<Params>(DEFAULT_PARAMS);
  const [ab, setAb] = useState<"original" | "processed">("original");
  const [processed, setProcessed] = useState<AudioBuffer | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [cover, setCover] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [loadingItem, setLoadingItem] = useState("");
  const [over, setOver] = useState(false);
  const [restored, setRestored] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const nodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playRef = useRef<{ ctxStart: number; from: number; buffer: AudioBuffer; offset: number } | null>(null);
  const rafRef = useRef(0);
  const dragRef = useRef<"in" | "out" | "seek" | null>(null);
  const lastKey = useRef("");
  const supported = localEngineSupported();

  const set = <K extends keyof Params>(k: K, v: Params[K]) => setP((x) => ({ ...x, [k]: v }));
  const dur = buffer?.duration || 0;
  const region = Math.max(0, outT - inT);

  const load = useCallback((src: Source, keep?: { inT: number; outT: number }) => {
    setSource(src);
    setBuffer(null);
    setProcessed(null);
    setAb("original");
    setDecodeError("");
    setZoom(1);
    decodeAudio(src.blob)
      .then((b) => {
        setBuffer(b);
        const i = keep ? Math.min(keep.inT, b.duration) : 0;
        const o = keep && keep.outT > i ? Math.min(keep.outT, b.duration) : b.duration;
        setInT(i);
        setOutT(o);
        setPos(i);
        const base = stripExt(src.name);
        const parts = base.split(" - ");
        setP((x) => ({
          ...x,
          title: keep ? x.title || base : parts.length > 1 ? parts.slice(1).join(" - ") : base,
          artist: keep ? x.artist : parts.length > 1 ? parts[0] : "",
        }));
      })
      .catch((e) => setDecodeError(e instanceof Error ? e.message : "could not read that file"));
  }, []);

  useEffect(() => {
    if (incoming && incoming.key !== lastKey.current) {
      lastKey.current = incoming.key;
      setRestored(true);
      load({ blob: incoming.blob, name: incoming.name });
      onIncomingUsed();
      return;
    }
    if (restored || incoming) return;
    setRestored(true);
    if (!restore) return;
    void loadScratch().then((s) => {
      if (!s || !(s.blob instanceof Blob)) return;
      setTool((s.tool as Tool) || "boot");
      setP({ ...DEFAULT_PARAMS, ...(s.params as Partial<Params>) });
      load({ blob: s.blob, name: s.name }, { inT: s.inT, outT: s.outT });
    });
  }, [incoming, restore, restored, load, onIncomingUsed]);

  useEffect(() => {
    if (!source || !buffer || !restore) return;
    const t = setTimeout(() => {
      void saveScratch({ blob: source.blob, name: source.name, inT, outT, tool, params: { ...p }, savedAt: Date.now() });
    }, 600);
    return () => clearTimeout(t);
  }, [source, buffer, inT, outT, tool, p, restore]);

  useEffect(() => {
    setProcessed(null);
    setAb("original");
  }, [tool, p, inT, outT]);

  useEffect(() => {
    if (!cover) {
      setCoverUrl("");
      return;
    }
    const u = URL.createObjectURL(cover);
    setCoverUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [cover]);

  const view = useMemo(() => {
    const span = dur / zoom;
    const center = playing || zoom > 1 ? pos : dur / 2;
    const start = Math.max(0, Math.min(dur - span, center - span / 2));
    return { start: Number.isFinite(start) ? start : 0, span: span || 1 };
  }, [dur, zoom, pos, playing]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const dark = document.documentElement.classList.contains("dark");
    if (!buffer) return;
    const data = buffer.getChannelData(0);
    const rate = buffer.sampleRate;
    const x = (t: number) => ((t - view.start) / view.span) * w;
    const ix = x(inT);
    const ox = x(outT);
    g.fillStyle = dark ? "rgba(16,185,129,0.12)" : "rgba(16,185,129,0.14)";
    g.fillRect(ix, 0, ox - ix, h);
    const cols = Math.max(1, Math.floor(w / 2));
    const mid = h / 2;
    for (let c = 0; c < cols; c++) {
      const t0 = view.start + (c / cols) * view.span;
      const t1 = view.start + ((c + 1) / cols) * view.span;
      const s0 = Math.floor(t0 * rate);
      const s1 = Math.min(data.length, Math.floor(t1 * rate));
      let peak = 0;
      const stride = Math.max(1, Math.floor((s1 - s0) / 64));
      for (let i = s0; i < s1; i += stride) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
      const inside = t0 >= inT && t0 <= outT;
      g.fillStyle = inside ? (dark ? "#34d399" : "#059669") : dark ? "#3f3f46" : "#d4d4d8";
      const bh = Math.max(1, peak * (h - 16));
      g.fillRect(c * 2, mid - bh / 2, 1.4, bh);
    }
    g.fillStyle = "#10b981";
    for (const hx of [ix, ox]) {
      g.fillRect(hx - 1, 0, 2, h);
      g.beginPath();
      g.roundRect(hx - 5, 4, 10, 16, 3);
      g.fill();
    }
    const px = x(pos);
    g.fillStyle = dark ? "#fafafa" : "#18181b";
    g.fillRect(px - 0.75, 0, 1.5, h);
  }, [buffer, view, inT, outT, pos]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const ro = new ResizeObserver(() => draw());
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [draw]);

  const stop = useCallback(() => {
    try {
      nodeRef.current?.stop();
    } catch {
      void 0;
    }
    nodeRef.current = null;
    playRef.current = null;
    cancelAnimationFrame(rafRef.current);
    setPlaying(false);
  }, []);

  useEffect(() => stop, [stop]);

  const play = useCallback(
    async (from?: number, which?: "original" | "processed") => {
      if (!buffer) return;
      stop();
      const ctx = audioContext();
      if (ctx.state === "suspended") await ctx.resume();
      const mode = which || ab;
      const start = Math.max(inT, Math.min(from ?? pos, outT - 0.05));
      const node = ctx.createBufferSource();
      let offset = 0;
      if (mode === "processed" && processed) {
        node.buffer = processed;
        offset = Math.max(0, Math.min(processed.duration - 0.05, start - inT));
        node.connect(ctx.destination);
        node.start(0, offset);
      } else {
        node.buffer = buffer;
        node.connect(ctx.destination);
        node.start(0, start, Math.max(0.05, outT - start));
      }
      nodeRef.current = node;
      playRef.current = { ctxStart: ctx.currentTime, from: start, buffer: node.buffer!, offset };
      node.onended = () => {
        if (nodeRef.current === node) {
          nodeRef.current = null;
          setPlaying(false);
          cancelAnimationFrame(rafRef.current);
        }
      };
      setPlaying(true);
      const tick = () => {
        const st = playRef.current;
        if (!st) return;
        const t = st.from + (ctx.currentTime - st.ctxStart);
        setPos(Math.min(outT, t));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [buffer, processed, ab, inT, outT, pos, stop]
  );

  const timeAt = (clientX: number) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(dur, view.start + ((clientX - rect.left) / rect.width) * view.span));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!buffer) return;
    const rect = wrapRef.current!.getBoundingClientRect();
    const xIn = ((inT - view.start) / view.span) * rect.width + rect.left;
    const xOut = ((outT - view.start) / view.span) * rect.width + rect.left;
    const hit = e.pointerType === "touch" ? 18 : 9;
    dragRef.current = Math.abs(e.clientX - xIn) <= hit ? "in" : Math.abs(e.clientX - xOut) <= hit ? "out" : "seek";
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    onPointerMove(e);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const mode = dragRef.current;
    if (!mode || !buffer) return;
    const t = timeAt(e.clientX);
    if (mode === "in") setInT(Math.min(t, outT - 0.05));
    else if (mode === "out") setOutT(Math.max(t, inT + 0.05));
    else setPos(Math.max(inT, Math.min(outT, t)));
  };

  const onPointerUp = () => {
    const mode = dragRef.current;
    dragRef.current = null;
    if (mode === "seek" && playing) void play(pos);
  };

  const bootCap = (() => {
    const preset = BOOT[p.boot];
    return preset.max ? (p.maxLen > 0 ? Math.min(p.maxLen, preset.max) : preset.max) : p.maxLen;
  })();

  const regionArgs = () => (inT > 0.01 || outT < dur - 0.01 ? ["-ss", inT.toFixed(3), "-to", outT.toFixed(3)] : []);

  const estimate = (() => {
    if (!buffer) return null;
    let secs = region;
    if (tool === "boot" && bootCap > 0) secs = Math.min(secs, bootCap);
    if (tool === "loop") return { label: "export loop .wav", bytes: Math.max(0, secs - p.xfade / 1000) * buffer.sampleRate * buffer.numberOfChannels * 2 };
    if (tool === "boot") {
      const pr = BOOT[p.boot];
      const chans = p.boot === "game" ? 1 : 2;
      const bytes = pr.kbps ? (secs * pr.kbps * 1000) / 8 : secs * sampleRate * chans * 2;
      return { label: `export ${pr.ext}`, bytes };
    }
    if (tool === "split") return { label: `export ${p.split === "instrumental" ? "instrumental" : "vocals"} ${p.splitFmt}`, bytes: p.splitFmt === "mp3" ? (secs * 256000) / 8 : secs * sampleRate * 4 };
    return { label: `save tagged ${p.tagFmt}`, bytes: p.tagFmt === "flac" ? secs * sampleRate * 2.4 : (secs * 256000) / 8 };
  })();

  const runTool = async (forPreview: boolean): Promise<Blob | null> => {
    if (!source || !buffer) return null;
    if (tool === "loop") {
      return encodeWav(sliceLoop(buffer, inT, outT, p.xfade / 1000));
    }
    const reg = regionArgs();
    if (tool === "boot") {
      const pr = BOOT[p.boot];
      const filters = bootFilters(p, bootCap);
      const out = forPreview ? { ext: "wav", codec: ["-c:a", "pcm_s16le", "-ar", "44100"], mime: "audio/wav" } : { ext: pr.ext, codec: pr.codec(sampleRate), mime: pr.mime };
      return runLocal({
        input: source.blob,
        inputName: source.name,
        outputName: `out.${out.ext}`,
        args: (i, o) => [...reg, "-i", i, "-vn", ...(filters.length ? ["-af", filters.join(",")] : []), ...out.codec, o],
        mime: out.mime,
        onProgress: (n) => setPct(n),
      });
    }
    if (tool === "split") {
      const fmt = forPreview ? "wav" : p.splitFmt;
      const codec = fmt === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "256k"] : ["-c:a", "pcm_s16le", "-ar", String(sampleRate)];
      return runLocal({
        input: source.blob,
        inputName: source.name,
        outputName: `out.${fmt}`,
        args: (i, o) => [...reg, "-i", i, "-vn", ...SPLIT_GRAPH[p.split], ...codec, o],
        mime: fmt === "mp3" ? "audio/mpeg" : "audio/wav",
        onProgress: (n) => setPct(n),
      });
    }
    const art = cover ? await toJpeg(cover) : null;
    const same = extOf(source.name) === p.tagFmt && !reg.length;
    const audio = same ? ["-c:a", "copy"] : p.tagFmt === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "256k"] : p.tagFmt === "m4a" ? ["-c:a", "aac", "-b:a", "256k"] : ["-c:a", "flac"];
    const meta = (
      [
        ["title", p.title],
        ["artist", p.artist],
        ["album", p.album],
        ["date", p.year],
      ] as const
    )
      .filter(([, v]) => v.trim())
      .flatMap(([k, v]) => ["-metadata", `${k}=${v.trim()}`]);
    const id3 = p.tagFmt === "mp3" ? ["-id3v2_version", "3"] : [];
    return runLocal({
      input: source.blob,
      inputName: source.name,
      outputName: `out.${p.tagFmt}`,
      extras: art ? [{ name: "cover.jpg", data: art }] : [],
      args: (i, o, x) =>
        art
          ? [...reg, "-i", i, "-i", x["cover.jpg"], "-map", "0:a", "-map", "1:v", ...audio, "-c:v", "copy", "-disposition:v", "attached_pic", "-metadata:s:v", "title=Album cover", "-metadata:s:v", "comment=Cover (front)", ...id3, ...meta, o]
          : [...reg, "-i", i, "-map", "0:a", ...audio, ...id3, ...meta, o],
      mime: p.tagFmt === "mp3" ? "audio/mpeg" : p.tagFmt === "m4a" ? "audio/mp4" : "audio/flac",
      onProgress: (n) => setPct(n),
    });
  };

  const outName = () => {
    if (!source) return "export";
    const base = stripExt(source.name);
    if (tool === "loop") return `${base} (loop).wav`;
    if (tool === "boot") return `${base} (${p.boot}).${BOOT[p.boot].ext}`;
    if (tool === "split") return `${base} (${p.split === "instrumental" ? "instrumental" : "vocals"}).${p.splitFmt}`;
    return `${[p.artist.trim(), p.title.trim()].filter(Boolean).join(" - ") || base}.${p.tagFmt}`.replace(/[\\/:*?"<>|]/g, " ");
  };

  const exportNow = async () => {
    setBusy(true);
    setPct(1);
    try {
      const blob = await runTool(false);
      if (blob) {
        const name = outName();
        saveBlob(blob, name);
        toast(`saved ${name} · ${formatBytes(blob.size)}`);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "that didn't work");
    } finally {
      setBusy(false);
    }
  };

  const renderPreview = async () => {
    if (tool === "tags") return;
    setPreviewBusy(true);
    setPct(1);
    try {
      const blob = await runTool(true);
      if (!blob) return;
      const b = tool === "loop" ? sliceLoop(buffer!, inT, outT, p.xfade / 1000) : await decodeAudio(blob);
      setProcessed(b);
      setAb("processed");
      void play(pos, "processed");
    } catch (e) {
      toast(e instanceof Error ? e.message : "could not build the preview");
    } finally {
      setPreviewBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (e.code === "Space" && buffer) {
        e.preventDefault();
        if (playing) stop();
        else void play();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [buffer, playing, play, stop]);

  const pickLibrary = async (item: LibraryItem) => {
    setLoadingItem(item.id);
    try {
      const blob = await item.load();
      load({ blob, name: item.name });
      setDrawer(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "could not load that track");
    } finally {
      setLoadingItem("");
    }
  };

  const takeFile = (f?: File | null) => {
    if (f) load({ blob: f, name: f.name });
  };

  const input = "w-full h-10 px-3 rounded-xl border border-zinc-200 dark:border-white/10 bg-white/70 dark:bg-[#161a18] text-sm outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 transition-all";
  const card = "rounded-3xl border border-zinc-200 dark:border-white/[0.08] bg-white/70 dark:bg-[#111413]/85 backdrop-blur";
  const sessionItems = library.filter((l) => l.group === "session");
  const historyItems = library.filter((l) => l.group === "history");
  const ready = !!buffer && region > 0.05;

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-24 lg:py-12">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-semibold">studio</h1>
          <p className="text-sm text-zinc-500 mt-0.5">trim, preview and export audio right in your browser</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setDrawer((v) => !v)} className={cn("h-9 px-3.5 rounded-xl text-sm font-medium transition-colors", drawer ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/10")}>
            library{library.length ? ` · ${library.length}` : ""}
          </button>
          <button onClick={() => fileRef.current?.click()} className="h-9 px-3.5 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/10 transition-colors">
            open file
          </button>
          <input ref={fileRef} type="file" accept="audio/*,video/*,.mp3,.m4a,.wav,.ogg,.opus,.flac,.mp4,.webm,.mkv,.mov" className="hidden" onChange={(e) => { takeFile(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </div>

      {!supported && (
        <div className="mb-5 px-4 py-3 rounded-xl border border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs">
          this browser can't run the local engine. try a recent chrome, edge, firefox or safari.
        </div>
      )}

      {drawer && (
        <div className={cn(card, "mb-5 p-4 animate-riseIn")}>
          {library.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">nothing saved yet. finished downloads and your history show up here.</p>
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              {([
                ["session", "from this session", sessionItems],
                ["history", "from history", historyItems],
              ] as const).map(([id, label, items]) => (
                <div key={id}>
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500 mb-2">{label}</p>
                  {items.length === 0 ? (
                    <p className="text-xs text-zinc-400">nothing here yet</p>
                  ) : (
                    <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                      {items.map((it) => (
                        <button key={it.id} onClick={() => void pickLibrary(it)} disabled={!!loadingItem} className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left text-sm hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-60 transition-colors">
                          <span className="truncate">{it.name}</span>
                          <span className="shrink-0 text-[11px] text-zinc-500">{loadingItem === it.id ? "loading..." : it.detail || "open"}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid lg:grid-cols-[minmax(0,1fr)_380px] gap-5 items-start">
        <section className={cn(card, "p-4 sm:p-5")}>
          <div className="flex items-center justify-between gap-3 mb-3 min-h-[28px]">
            <p className="text-sm font-medium truncate">{source ? source.name : "no track loaded"}</p>
            {buffer && <span className="shrink-0 text-[11px] text-zinc-500 tabular-nums">{buffer.sampleRate / 1000} kHz · {buffer.numberOfChannels === 1 ? "mono" : "stereo"}</span>}
          </div>

          <div
            ref={wrapRef}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); takeFile(e.dataTransfer.files?.[0]); }}
            className={cn(
              "relative h-40 sm:h-48 rounded-2xl overflow-hidden select-none touch-none transition-colors",
              buffer ? "bg-zinc-100 dark:bg-[#0c0f0e] cursor-pointer" : "border-2 border-dashed",
              !buffer && (over ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-300 dark:border-white/10 bg-zinc-50/60 dark:bg-[#0c0f0e]")
            )}
          >
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
            {!buffer && (
              <div className="absolute inset-0 grid place-items-center text-center px-6 pointer-events-none">
                <div>
                  <p className="text-sm font-medium">{decodeError ? decodeError : source ? "reading audio..." : "drop a track here"}</p>
                  {!source && <p className="text-xs text-zinc-500 mt-1">or use open file or library above · nothing leaves your device</p>}
                </div>
              </div>
            )}
          </div>

          {zoom > 1 && buffer && (
            <input
              type="range"
              min={0}
              max={Math.max(0, dur)}
              step={0.01}
              value={pos}
              onChange={(e) => setPos(Number(e.target.value))}
              className="w-full mt-2 accent-emerald-500"
              aria-label="scroll the waveform"
            />
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              onClick={() => (playing ? stop() : void play())}
              disabled={!buffer}
              aria-label={playing ? "pause" : "play"}
              className="w-11 h-11 grid place-items-center rounded-full bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 disabled:opacity-30 active:scale-95 transition-all"
            >
              {playing ? (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              ) : (
                <svg className="w-4 h-4 ml-0.5" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5.5v13a1 1 0 001.5.86l11-6.5a1 1 0 000-1.72l-11-6.5A1 1 0 007 5.5z" /></svg>
              )}
            </button>
            <span className="font-mono text-sm tabular-nums text-zinc-700 dark:text-zinc-200">{clock(pos)} <span className="text-zinc-400">/ {clock(dur)}</span></span>
            <div className="flex-1" />
            <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-white/[0.06] p-0.5" role="group" aria-label="compare original and processed">
              {(["original", "processed"] as const).map((m) => (
                <button
                  key={m}
                  disabled={!buffer || (m === "processed" && !processed)}
                  onClick={() => { setAb(m); if (playing) void play(pos, m); }}
                  className={cn("px-3 h-8 text-xs rounded-[10px] transition-all disabled:opacity-40", ab === m ? "bg-white dark:bg-[#1c211f] shadow-sm text-zinc-900 dark:text-white" : "text-zinc-500")}
                >
                  {m === "original" ? "A · original" : "B · processed"}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center rounded-xl bg-zinc-100 dark:bg-white/[0.06] p-0.5">
              <button onClick={() => setZoom((z) => Math.max(1, z / 2))} disabled={!buffer || zoom <= 1} className="w-8 h-8 rounded-[10px] text-sm disabled:opacity-30" aria-label="zoom out">−</button>
              <span className="w-9 text-center text-[11px] tabular-nums text-zinc-500">{zoom}x</span>
              <button onClick={() => setZoom((z) => Math.min(32, z * 2))} disabled={!buffer || zoom >= 32} className="w-8 h-8 rounded-[10px] text-sm disabled:opacity-30" aria-label="zoom in">+</button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <button disabled={!buffer} onClick={() => setInT(Math.min(pos, outT - 0.05))} className="h-9 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/10 disabled:opacity-40 transition-colors">set in · {clock(inT)}</button>
            <button disabled={!buffer} onClick={() => setOutT(Math.max(pos, inT + 0.05))} className="h-9 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/10 disabled:opacity-40 transition-colors">set out · {clock(outT)}</button>
            <button disabled={!buffer} onClick={() => { setInT(0); setOutT(dur); }} className="h-9 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/10 disabled:opacity-40 transition-colors">select all</button>
            <button
              disabled={!buffer}
              onClick={() => { onUseClip(inT.toFixed(2), outT.toFixed(2)); toast("in and out copied to clip · subs"); }}
              className="h-9 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/10 disabled:opacity-40 transition-colors"
            >
              use as clip
            </button>
          </div>
          {buffer && <p className="mt-3 text-[11px] text-zinc-500 tabular-nums">selection {clock(region)} · drag the green handles or tap the waveform to move the playhead · space plays</p>}
        </section>

        <aside className={cn(card, "p-4 sm:p-5 space-y-5")}>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-zinc-100 dark:bg-white/[0.04]">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTool(t.id)}
                className={cn("h-10 rounded-xl text-[13px] font-medium whitespace-nowrap transition-all", tool === t.id ? "bg-white dark:bg-[#1c211f] shadow-sm text-zinc-900 dark:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200")}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tool === "boot" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(BOOT) as BootId[]).map((id) => (
                  <button key={id} onClick={() => set("boot", id)} className={cn("p-2.5 rounded-xl border text-left transition-colors", p.boot === id ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-200 dark:border-white/[0.08] hover:border-zinc-400 dark:hover:border-white/20")}>
                    <p className="text-[13px] font-medium leading-tight">{BOOT[id].label}</p>
                    <p className="text-[11px] text-zinc-500">{BOOT[id].note}</p>
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-between gap-3"><span className="text-sm">normalize loudness</span><Toggle checked={p.normalize} onChange={(v) => set("normalize", v)} label="normalize loudness" /></label>
              <label className="flex items-center justify-between gap-3"><span className="text-sm">trim silence</span><Toggle checked={p.trim} onChange={(v) => set("trim", v)} label="trim silence" /></label>
              {([
                ["fadeIn", "fade in", 0, 1000, 5, "ms"],
                ["fadeOut", "fade out", 0, 3000, 10, "ms"],
                ["maxLen", "max length", 0, 60, 1, "s"],
              ] as const).map(([k, label, min, max, step, unit]) => (
                <label key={k} className="block">
                  <span className="flex justify-between text-sm mb-1">
                    {label}
                    <span className="text-xs text-zinc-500 tabular-nums">{k === "maxLen" ? (bootCap > 0 ? `${bootCap} s` : "full") : `${p[k]} ${unit}`}</span>
                  </span>
                  <input type="range" min={min} max={max} step={step} value={p[k]} onChange={(e) => set(k, Number(e.target.value))} className="w-full accent-emerald-500" />
                </label>
              ))}
            </div>
          )}

          {tool === "loop" && (
            <div className="space-y-4">
              <p className="text-xs text-zinc-500 leading-relaxed">the in and out handles set the loop. preview B plays it on repeat with the seam crossfaded so you can hear any click.</p>
              <label className="block">
                <span className="flex justify-between text-sm mb-1">seam crossfade <span className="text-xs text-zinc-500 tabular-nums">{p.xfade} ms</span></span>
                <input type="range" min={0} max={500} step={5} value={p.xfade} onChange={(e) => set("xfade", Number(e.target.value))} className="w-full accent-emerald-500" />
              </label>
              <p className="text-xs text-zinc-500 tabular-nums">exact range {inT.toFixed(2)}s → {outT.toFixed(2)}s</p>
            </div>
          )}

          {tool === "split" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  ["instrumental", "instrumental", "removes center vocals"],
                  ["vocals", "vocal focus", "boosts the vocal range"],
                ] as const).map(([id, label, desc]) => (
                  <button key={id} onClick={() => set("split", id)} className={cn("p-2.5 rounded-xl border text-left transition-colors", p.split === id ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-200 dark:border-white/[0.08] hover:border-zinc-400 dark:hover:border-white/20")}>
                    <p className="text-[13px] font-medium">{label}</p>
                    <p className="text-[11px] text-zinc-500">{desc}</p>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">format</span>
                <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-white/[0.06] p-0.5">
                  {(["mp3", "wav"] as const).map((f) => (
                    <button key={f} onClick={() => set("splitFmt", f)} className={cn("px-3 h-8 text-sm rounded-[10px]", p.splitFmt === f ? "bg-white dark:bg-[#1c211f] shadow-sm" : "text-zinc-500")}>{f}</button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-zinc-500 leading-relaxed">a quick stereo trick, not an ai stem splitter. best on studio tracks with centered vocals.</p>
            </div>
          )}

          {tool === "tags" && (
            <div className="space-y-3">
              <div className="flex gap-3">
                <button onClick={() => coverRef.current?.click()} className="shrink-0 w-24 h-24 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-white/10 hover:border-emerald-500 overflow-hidden grid place-items-center text-[11px] text-zinc-500 transition-colors">
                  {coverUrl ? <img src={coverUrl} alt="cover art" className="w-full h-full object-cover" /> : "add cover"}
                </button>
                <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={(e) => { setCover(e.target.files?.[0] || null); e.target.value = ""; }} />
                <div className="flex-1 space-y-2 min-w-0">
                  <input value={p.title} onChange={(e) => set("title", e.target.value)} placeholder="title" className={input} />
                  <input value={p.artist} onChange={(e) => set("artist", e.target.value)} placeholder="artist" className={input} />
                </div>
              </div>
              <div className="grid grid-cols-[1fr_88px] gap-2">
                <input value={p.album} onChange={(e) => set("album", e.target.value)} placeholder="album" className={input} />
                <input value={p.year} onChange={(e) => set("year", e.target.value.replace(/[^\d]/g, "").slice(0, 4))} placeholder="year" className={input} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">save as</span>
                <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-white/[0.06] p-0.5">
                  {(["mp3", "m4a", "flac"] as const).map((f) => (
                    <button key={f} onClick={() => set("tagFmt", f)} className={cn("px-3 h-8 text-sm rounded-[10px]", p.tagFmt === f ? "bg-white dark:bg-[#1c211f] shadow-sm" : "text-zinc-500")}>{f}</button>
                  ))}
                </div>
              </div>
              {cover && <button onClick={() => setCover(null)} className="text-xs text-red-500 hover:underline">remove cover</button>}
            </div>
          )}

          <div className="space-y-2 pt-1">
            {tool !== "tags" && (
              <button
                onClick={() => void renderPreview()}
                disabled={!ready || previewBusy || busy}
                className="w-full h-10 rounded-xl text-sm font-medium border border-zinc-200 dark:border-white/10 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
              >
                {previewBusy ? `building preview · ${pct}%` : processed ? "rebuild preview B" : "preview processed (B)"}
              </button>
            )}
            <button
              onClick={() => void exportNow()}
              disabled={!ready || busy}
              className={cn(
                "relative w-full h-12 rounded-xl overflow-hidden text-sm font-semibold transition-all",
                ready ? "bg-emerald-500 hover:bg-emerald-600 text-white shadow-lg shadow-emerald-500/20 active:scale-[0.99]" : "border border-zinc-200 dark:border-white/10 text-zinc-400 cursor-not-allowed"
              )}
            >
              {busy && <span className="absolute inset-y-0 left-0 bg-emerald-700/50 transition-[width] duration-300" style={{ width: `${pct}%` }} />}
              <span className="relative">
                {busy ? `exporting · ${pct}%` : !buffer ? "load a track to export" : estimate ? `${estimate.label} · ~${formatBytes(estimate.bytes)}` : "export"}
              </span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
