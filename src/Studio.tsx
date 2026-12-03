import { useEffect, useMemo, useRef, useState } from "react";
import { cn, Toggle } from "./ui";
import { runLocal, localEngineSupported } from "./local/ffmpeg";
import { decodeAudio, peaks, sliceLoop, encodeWav, formatClock, saveBlob, audioContext } from "./local/audio";
import { stripExt, extOf } from "./local/naming";

export interface ReadyFile {
  id: string;
  name: string;
  url: string;
}

interface Source {
  blob: Blob;
  name: string;
}

type Tool = "boot" | "loop" | "split" | "tags";

const TOOLS: { id: Tool; label: string; desc: string }[] = [
  { id: "boot", label: "boot & alert sounds", desc: "one-click presets for startup chimes, notifications and game packs" },
  { id: "loop", label: "loop & seam checker", desc: "preview a seamless loop and pick exact start and end times" },
  { id: "split", label: "vocal split", desc: "quick instrumental or vocal-focus versions" },
  { id: "tags", label: "tags & cover art", desc: "title, artist and album art before you save" },
];

const BOOT_PRESETS = [
  { id: "windows", label: "Windows sound", note: ".wav · 44.1 kHz 16-bit", ext: "wav", mime: "audio/wav", codec: ["-c:a", "pcm_s16le", "-ar", "44100"], max: 0 },
  { id: "mac", label: "macOS alert", note: ".aiff · 44.1 kHz", ext: "aiff", mime: "audio/aiff", codec: ["-c:a", "pcm_s16be", "-ar", "44100"], max: 0 },
  { id: "android", label: "Android notification", note: ".ogg · vorbis", ext: "ogg", mime: "audio/ogg", codec: ["-c:a", "libvorbis", "-q:a", "6", "-ar", "44100"], max: 0 },
  { id: "iphone", label: "iPhone ringtone", note: ".m4r · 30 s max", ext: "m4r", mime: "audio/mp4", codec: ["-c:a", "aac", "-b:a", "256k", "-ar", "44100", "-f", "ipod"], max: 30 },
  { id: "game", label: "game / mod pack", note: ".ogg · 44.1 kHz mono", ext: "ogg", mime: "audio/ogg", codec: ["-c:a", "libvorbis", "-q:a", "5", "-ar", "44100", "-ac", "1"], max: 0 },
  { id: "discord", label: "Discord soundboard", note: ".mp3 · 5 s max", ext: "mp3", mime: "audio/mpeg", codec: ["-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100"], max: 5 },
] as const;

function SourcePicker({
  source,
  setSource,
  ready,
  accept,
}: {
  source: Source | null;
  setSource: (s: Source | null) => void;
  ready: ReadyFile[];
  accept: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [loading, setLoading] = useState("");

  const pickReady = async (r: ReadyFile) => {
    setLoading(r.id);
    try {
      const res = await fetch(r.url);
      if (!res.ok) throw new Error();
      setSource({ blob: await res.blob(), name: r.name });
    } catch {
      setSource(null);
    } finally {
      setLoading("");
    }
  };

  if (source) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-emerald-400/40 bg-emerald-500/10">
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{source.name}</p>
          <p className="text-[11px] text-zinc-500">{(source.blob.size / (1024 * 1024)).toFixed(2)} MB · ready</p>
        </div>
        <button onClick={() => setSource(null)} className="shrink-0 px-3 py-1.5 rounded-lg text-xs bg-white/70 dark:bg-zinc-900/70 hover:bg-white dark:hover:bg-zinc-800 transition-colors">
          change
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) setSource({ blob: f, name: f.name });
        }}
        onClick={() => ref.current?.click()}
        className={cn(
          "rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition-colors",
          over
            ? "border-emerald-500 bg-emerald-500/10"
            : "border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 bg-white/40 dark:bg-zinc-900/40"
        )}
      >
        <p className="text-sm font-medium">drop an audio or video file</p>
        <p className="text-xs text-zinc-500 mt-1">or click to browse · it never leaves your device</p>
        <input
          ref={ref}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setSource({ blob: f, name: f.name });
            e.target.value = "";
          }}
        />
      </div>
      {ready.length > 0 && (
        <div>
          <p className="text-[11px] text-zinc-500 mb-1.5">or use something you just downloaded</p>
          <div className="flex flex-wrap gap-1.5">
            {ready.slice(0, 8).map((r) => (
              <button
                key={r.id}
                onClick={() => void pickReady(r)}
                className="max-w-full truncate px-2.5 py-1 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
              >
                {loading === r.id ? "loading..." : r.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function RunButton({ busy, pct, label, onClick, disabled }: { busy: boolean; pct: number; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={busy || disabled}
      className="relative w-full h-11 rounded-xl overflow-hidden text-white font-medium bg-emerald-500 hover:bg-emerald-600 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-emerald-500/20"
    >
      {busy && <span className="absolute inset-y-0 left-0 bg-emerald-700/50 transition-[width] duration-300" style={{ width: `${pct}%` }} />}
      <span className="relative">{busy ? `working · ${pct}%` : label}</span>
    </button>
  );
}

function BootTool({ source, toast }: { source: Source | null; toast: (t: string) => void }) {
  const [preset, setPreset] = useState<(typeof BOOT_PRESETS)[number]["id"]>("windows");
  const [normalize, setNormalize] = useState(true);
  const [trim, setTrim] = useState(true);
  const [fadeIn, setFadeIn] = useState(15);
  const [fadeOut, setFadeOut] = useState(120);
  const [maxLen, setMaxLen] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const p = BOOT_PRESETS.find((x) => x.id === preset)!;
  const cap = p.max ? (maxLen > 0 ? Math.min(maxLen, p.max) : p.max) : maxLen;

  const run = async () => {
    if (!source) return;
    setBusy(true);
    setPct(1);
    try {
      const filters: string[] = [];
      if (trim) {
        const sr = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.02";
        filters.push(sr, "areverse", sr, "areverse");
      }
      if (cap > 0) filters.push(`atrim=0:${cap}`, "asetpts=PTS-STARTPTS");
      if (normalize) filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
      if (fadeIn > 0) filters.push(`afade=t=in:st=0:d=${(fadeIn / 1000).toFixed(3)}`);
      if (fadeOut > 0) filters.push("areverse", `afade=t=in:st=0:d=${(fadeOut / 1000).toFixed(3)}`, "areverse");
      const name = `${stripExt(source.name)} (${p.id}).${p.ext}`;
      const blob = await runLocal({
        input: source.blob,
        inputName: source.name,
        outputName: `out.${p.ext}`,
        args: (i, o) => ["-i", i, "-vn", ...(filters.length ? ["-af", filters.join(",")] : []), ...p.codec, o],
        mime: p.mime,
        onProgress: (n) => setPct(n),
      });
      saveBlob(blob, name);
      toast(`saved ${name}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "that didn't work");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {BOOT_PRESETS.map((b) => (
          <button
            key={b.id}
            onClick={() => setPreset(b.id)}
            className={cn(
              "p-3 rounded-xl border text-left transition-colors",
              preset === b.id ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 hover:border-zinc-400"
            )}
          >
            <p className="text-sm font-medium">{b.label}</p>
            <p className="text-[11px] text-zinc-500">{b.note}</p>
          </button>
        ))}
      </div>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4 p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50">
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block text-sm">normalize loudness</span>
            <span className="block text-[11px] text-zinc-500">even volume, no clipping</span>
          </span>
          <Toggle checked={normalize} onChange={setNormalize} label="normalize loudness" />
        </label>
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block text-sm">trim silence</span>
            <span className="block text-[11px] text-zinc-500">cut dead air at both ends</span>
          </span>
          <Toggle checked={trim} onChange={setTrim} label="trim silence" />
        </label>
        <label className="block">
          <span className="flex justify-between text-sm mb-1">fade in <span className="text-xs text-zinc-500 tabular-nums">{fadeIn} ms</span></span>
          <input type="range" min={0} max={1000} step={5} value={fadeIn} onChange={(e) => setFadeIn(Number(e.target.value))} className="w-full accent-emerald-500" />
        </label>
        <label className="block">
          <span className="flex justify-between text-sm mb-1">fade out <span className="text-xs text-zinc-500 tabular-nums">{fadeOut} ms</span></span>
          <input type="range" min={0} max={3000} step={10} value={fadeOut} onChange={(e) => setFadeOut(Number(e.target.value))} className="w-full accent-emerald-500" />
        </label>
        <label className="block sm:col-span-2">
          <span className="flex justify-between text-sm mb-1">
            max length
            <span className="text-xs text-zinc-500 tabular-nums">{cap > 0 ? `${cap} s` : "full length"}{p.max ? ` · preset limit ${p.max} s` : ""}</span>
          </span>
          <input type="range" min={0} max={60} step={1} value={maxLen} onChange={(e) => setMaxLen(Number(e.target.value))} className="w-full accent-emerald-500" />
        </label>
      </div>
      <RunButton busy={busy} pct={pct} label={source ? `export ${p.label.toLowerCase()}` : "pick a file first"} onClick={() => void run()} disabled={!source} />
    </div>
  );
}

function LoopTool({ source, toast, onUseClip }: { source: Source | null; toast: (t: string) => void; onUseClip: (start: string, end: string) => void }) {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [error, setError] = useState("");
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [xfade, setXfade] = useState(40);
  const [playing, setPlaying] = useState(false);
  const nodeRef = useRef<AudioBufferSourceNode | null>(null);

  useEffect(() => {
    let alive = true;
    setBuffer(null);
    setError("");
    if (!source) return;
    decodeAudio(source.blob)
      .then((b) => {
        if (!alive) return;
        setBuffer(b);
        setStart(0);
        setEnd(Math.min(b.duration, 8));
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "could not read that file"));
    return () => {
      alive = false;
    };
  }, [source]);

  const stop = () => {
    try {
      nodeRef.current?.stop();
    } catch {
      void 0;
    }
    nodeRef.current = null;
    setPlaying(false);
  };

  useEffect(() => stop, []);

  const bars = useMemo(() => (buffer ? peaks(buffer, 120) : []), [buffer]);
  const dur = buffer?.duration || 0;

  const play = async () => {
    if (!buffer || end - start < 0.05) return;
    stop();
    const ctx = audioContext();
    if (ctx.state === "suspended") await ctx.resume();
    const loop = sliceLoop(buffer, start, end, xfade / 1000);
    const node = ctx.createBufferSource();
    node.buffer = loop;
    node.loop = true;
    node.connect(ctx.destination);
    node.start();
    nodeRef.current = node;
    setPlaying(true);
  };

  useEffect(() => {
    if (playing) void play();
  }, [start, end, xfade]);

  const exportLoop = () => {
    if (!buffer || !source) return;
    const blob = encodeWav(sliceLoop(buffer, start, end, xfade / 1000));
    const name = `${stripExt(source.name)} (loop).wav`;
    saveBlob(blob, name);
    toast(`saved ${name}`);
  };

  if (!source) return <p className="text-sm text-zinc-500 text-center py-6">pick a file above to start</p>;
  if (error) return <p className="text-sm text-red-500 text-center py-6">{error}</p>;
  if (!buffer) return <p className="text-sm text-zinc-500 text-center py-6">reading audio...</p>;

  return (
    <div className="space-y-5">
      <div className="relative h-24 rounded-xl bg-zinc-100 dark:bg-zinc-900 overflow-hidden flex items-center gap-px px-1">
        <div
          className="absolute inset-y-0 bg-emerald-500/15 border-x-2 border-emerald-500"
          style={{ left: `${(start / dur) * 100}%`, width: `${Math.max(0.5, ((end - start) / dur) * 100)}%` }}
        />
        {bars.map((v, i) => (
          <span key={i} className="relative flex-1 rounded-full bg-zinc-400 dark:bg-zinc-600" style={{ height: `${Math.max(4, v * 100)}%` }} />
        ))}
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <label className="block">
          <span className="flex justify-between text-sm mb-1">start <span className="text-xs text-zinc-500 tabular-nums">{formatClock(start)}</span></span>
          <input type="range" min={0} max={dur} step={0.01} value={start} onChange={(e) => setStart(Math.min(Number(e.target.value), end - 0.05))} className="w-full accent-emerald-500" />
        </label>
        <label className="block">
          <span className="flex justify-between text-sm mb-1">end <span className="text-xs text-zinc-500 tabular-nums">{formatClock(end)}</span></span>
          <input type="range" min={0} max={dur} step={0.01} value={end} onChange={(e) => setEnd(Math.max(Number(e.target.value), start + 0.05))} className="w-full accent-emerald-500" />
        </label>
        <label className="block sm:col-span-2">
          <span className="flex justify-between text-sm mb-1">seam crossfade <span className="text-xs text-zinc-500 tabular-nums">{xfade} ms</span></span>
          <input type="range" min={0} max={500} step={5} value={xfade} onChange={(e) => setXfade(Number(e.target.value))} className="w-full accent-emerald-500" />
        </label>
      </div>
      <p className="text-xs text-zinc-500 text-center tabular-nums">
        loop length {formatClock(end - start)} · exact range {start.toFixed(2)}s → {end.toFixed(2)}s
      </p>
      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => (playing ? stop() : void play())} className={cn("h-11 rounded-xl text-sm font-medium transition-colors", playing ? "bg-amber-500 text-white" : "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900")}>
          {playing ? "stop" : "preview loop"}
        </button>
        <button onClick={exportLoop} className="h-11 rounded-xl text-sm font-medium bg-emerald-500 hover:bg-emerald-600 text-white transition-colors">
          export .wav
        </button>
        <button
          onClick={() => {
            onUseClip(start.toFixed(2), end.toFixed(2));
            toast("timestamps copied to clip · subs");
          }}
          className="h-11 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
        >
          use as clip
        </button>
      </div>
    </div>
  );
}

function SplitTool({ source, toast }: { source: Source | null; toast: (t: string) => void }) {
  const [mode, setMode] = useState<"instrumental" | "vocals">("instrumental");
  const [fmt, setFmt] = useState<"mp3" | "wav">("mp3");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);

  const run = async () => {
    if (!source) return;
    setBusy(true);
    setPct(1);
    try {
      const codec = fmt === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "256k"] : ["-c:a", "pcm_s16le"];
      const graph =
        mode === "instrumental"
          ? ["-filter_complex", "[0:a]aformat=channel_layouts=stereo,asplit=2[a][b];[a]pan=stereo|c0=c0-c1|c1=c1-c0[side];[b]lowpass=f=140,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1[low];[side][low]amix=inputs=2:normalize=0[out]", "-map", "[out]"]
          : ["-af", "aformat=channel_layouts=stereo,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,highpass=f=180,lowpass=f=6500,equalizer=f=2500:t=q:w=1:g=4"];
      const name = `${stripExt(source.name)} (${mode === "instrumental" ? "instrumental" : "vocals"}).${fmt}`;
      const blob = await runLocal({
        input: source.blob,
        inputName: source.name,
        outputName: `out.${fmt}`,
        args: (i, o) => ["-i", i, "-vn", ...graph, ...codec, o],
        mime: fmt === "mp3" ? "audio/mpeg" : "audio/wav",
        onProgress: (n) => setPct(n),
      });
      saveBlob(blob, name);
      toast(`saved ${name}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "that didn't work");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2">
        {([
          ["instrumental", "instrumental", "removes center-panned vocals, keeps the bass"],
          ["vocals", "vocal focus", "boosts the vocal range, trims lows and highs"],
        ] as const).map(([id, label, desc]) => (
          <button
            key={id}
            onClick={() => setMode(id)}
            className={cn(
              "p-3 rounded-xl border text-left transition-colors",
              mode === id ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 hover:border-zinc-400"
            )}
          >
            <p className="text-sm font-medium">{label}</p>
            <p className="text-[11px] text-zinc-500">{desc}</p>
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <p className="text-sm">output</p>
        <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-zinc-800/80 p-0.5">
          {(["mp3", "wav"] as const).map((f) => (
            <button key={f} onClick={() => setFmt(f)} className={cn("px-3 py-1 text-sm rounded-[10px] transition-all", fmt === f ? "bg-white dark:bg-zinc-950 shadow-sm" : "text-zinc-500")}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-zinc-500 leading-relaxed">
        this is a quick stereo trick, not an ai stem splitter. it works best on studio tracks where the vocals sit in the center.
      </p>
      <RunButton busy={busy} pct={pct} label={source ? `make ${mode === "instrumental" ? "instrumental" : "vocal focus"} version` : "pick a file first"} onClick={() => void run()} disabled={!source} />
    </div>
  );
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
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not prepare the cover"))), "image/jpeg", 0.9)
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function TagsTool({ source, toast }: { source: Source | null; toast: (t: string) => void }) {
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [year, setYear] = useState("");
  const [cover, setCover] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState("");
  const [fmt, setFmt] = useState<"mp3" | "m4a" | "flac">("mp3");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const coverRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (source) {
      const base = stripExt(source.name);
      const parts = base.split(" - ");
      setTitle(parts.length > 1 ? parts.slice(1).join(" - ") : base);
      setArtist(parts.length > 1 ? parts[0] : "");
      const ext = extOf(source.name);
      if (ext === "m4a" || ext === "flac") setFmt(ext);
    }
  }, [source]);

  useEffect(() => {
    if (!cover) {
      setCoverUrl("");
      return;
    }
    const u = URL.createObjectURL(cover);
    setCoverUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [cover]);

  const run = async () => {
    if (!source) return;
    setBusy(true);
    setPct(1);
    try {
      const art = cover ? await toJpeg(cover) : null;
      const same = extOf(source.name) === fmt;
      const audio = same ? ["-c:a", "copy"] : fmt === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "256k"] : fmt === "m4a" ? ["-c:a", "aac", "-b:a", "256k"] : ["-c:a", "flac"];
      const meta = [
        ["title", title],
        ["artist", artist],
        ["album", album],
        ["date", year],
      ]
        .filter(([, v]) => v.trim())
        .flatMap(([k, v]) => ["-metadata", `${k}=${v.trim()}`]);
      const name = `${[artist.trim(), title.trim()].filter(Boolean).join(" - ") || stripExt(source.name)}.${fmt}`.replace(/[\\/:*?"<>|]/g, " ");
      const blob = await runLocal({
        input: source.blob,
        inputName: source.name,
        outputName: `out.${fmt}`,
        extras: art ? [{ name: "cover.jpg", data: art }] : [],
        args: (i, o, x) =>
          art
            ? ["-i", i, "-i", x["cover.jpg"], "-map", "0:a", "-map", "1:v", ...audio, "-c:v", "copy", "-disposition:v", "attached_pic", "-metadata:s:v", "title=Album cover", "-metadata:s:v", "comment=Cover (front)", ...(fmt === "mp3" ? ["-id3v2_version", "3"] : []), ...meta, o]
            : ["-i", i, "-map", "0:a", ...audio, ...(fmt === "mp3" ? ["-id3v2_version", "3"] : []), ...meta, o],
        mime: fmt === "mp3" ? "audio/mpeg" : fmt === "m4a" ? "audio/mp4" : "audio/flac",
        onProgress: (n) => setPct(n),
      });
      saveBlob(blob, name);
      toast(`saved ${name}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "that didn't work");
    } finally {
      setBusy(false);
    }
  };

  const input = "w-full h-10 px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/70 text-sm outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 transition-all";

  return (
    <div className="space-y-5">
      <div className="flex gap-4">
        <button
          onClick={() => coverRef.current?.click()}
          className="shrink-0 w-28 h-28 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 bg-white/40 dark:bg-zinc-900/40 overflow-hidden grid place-items-center text-[11px] text-zinc-500 transition-colors"
        >
          {coverUrl ? <img src={coverUrl} alt="cover art" className="w-full h-full object-cover" /> : "add cover art"}
        </button>
        <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={(e) => { setCover(e.target.files?.[0] || null); e.target.value = ""; }} />
        <div className="flex-1 grid grid-cols-2 gap-2">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="title" className={cn(input, "col-span-2")} />
          <input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="artist" className={input} />
          <input value={album} onChange={(e) => setAlbum(e.target.value)} placeholder="album" className={input} />
          <input value={year} onChange={(e) => setYear(e.target.value.replace(/[^\d]/g, "").slice(0, 4))} placeholder="year" className={input} />
          {cover && (
            <button onClick={() => setCover(null)} className="h-10 rounded-xl text-xs text-red-500 bg-red-500/10 hover:bg-red-500/20 transition-colors">
              remove cover
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between">
        <p className="text-sm">save as</p>
        <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-zinc-800/80 p-0.5">
          {(["mp3", "m4a", "flac"] as const).map((f) => (
            <button key={f} onClick={() => setFmt(f)} className={cn("px-3 py-1 text-sm rounded-[10px] transition-all", fmt === f ? "bg-white dark:bg-zinc-950 shadow-sm" : "text-zinc-500")}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <RunButton busy={busy} pct={pct} label={source ? "save with tags" : "pick a file first"} onClick={() => void run()} disabled={!source} />
    </div>
  );
}

export default function Studio({
  ready,
  toast,
  onUseClip,
}: {
  ready: ReadyFile[];
  toast: (t: string) => void;
  onUseClip: (start: string, end: string) => void;
}) {
  const [tool, setTool] = useState<Tool>("boot");
  const [source, setSource] = useState<Source | null>(null);
  const supported = localEngineSupported();
  const active = TOOLS.find((t) => t.id === tool)!;

  return (
    <div className="max-w-2xl mx-auto py-14 px-5">
      <div className="text-center mb-8">
        <h1 className="text-2xl font-semibold">studio</h1>
        <p className="text-sm text-zinc-500 mt-1">audio tools that run right in your browser, no engine needed</p>
      </div>

      {!supported && (
        <div className="mb-6 px-4 py-3 rounded-xl border border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs">
          this browser can't run the local engine. try a recent chrome, edge, firefox or safari.
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-6">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTool(t.id)}
            className={cn(
              "px-3 py-2.5 rounded-xl text-sm font-medium transition-all",
              tool === t.id ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 shadow-sm" : "bg-white/60 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="p-5 sm:p-6 rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-950/60 backdrop-blur space-y-5">
        <p className="text-xs text-zinc-500">{active.desc}</p>
        <SourcePicker source={source} setSource={setSource} ready={ready} accept="audio/*,video/*,.mp3,.m4a,.wav,.ogg,.opus,.flac,.mp4,.webm,.mkv,.mov" />
        {tool === "boot" && <BootTool source={source} toast={toast} />}
        {tool === "loop" && <LoopTool source={source} toast={toast} onUseClip={onUseClip} />}
        {tool === "split" && <SplitTool source={source} toast={toast} />}
        {tool === "tags" && <TagsTool source={source} toast={toast} />}
      </div>
    </div>
  );
}
