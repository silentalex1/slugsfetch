import { useEffect, useState } from "react";
import { cn, Toggle } from "./ui";
import {
  fetchMediaInfo,
  subtitlesUrl,
  saveToDisk,
  parseTimestamp,
  formatTimestamp,
  type MediaInfo,
} from "./api";

const LANGS = ["none", "en", "es", "fr", "de", "pt", "ja", "ko", "zh", "ru", "ar"];

export default function ClipTools({
  url,
  valid,
  engineOk,
  trimStart,
  setTrimStart,
  trimEnd,
  setTrimEnd,
  wantSubs,
  setWantSubs,
  subLang,
  setSubLang,
  toast,
}: {
  url: string;
  valid: boolean;
  engineOk: boolean;
  trimStart: string;
  setTrimStart: (v: string) => void;
  trimEnd: string;
  setTrimEnd: (v: string) => void;
  wantSubs: boolean;
  setWantSubs: (v: boolean) => void;
  subLang: string;
  setSubLang: (v: string) => void;
  toast: (t: string) => void;
}) {
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [infoError, setInfoError] = useState("");

  useEffect(() => {
    setInfo(null);
    setInfoError("");
    if (!valid || !engineOk) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await fetchMediaInfo(url, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if ("error" in r) setInfoError(r.error === "cancelled" ? "" : r.error);
      else setInfo(r);
    }, 450);
    return () => {
      clearTimeout(t);
      ctrl.abort();
      setLoading(false);
    };
  }, [url, valid, engineOk]);

  const dur = info?.duration || 0;
  const s = parseTimestamp(trimStart) ?? 0;
  const e = parseTimestamp(trimEnd) ?? dur;
  const startBad = trimStart.trim() !== "" && parseTimestamp(trimStart) == null;
  const endBad = trimEnd.trim() !== "" && parseTimestamp(trimEnd) == null;
  const orderBad = !startBad && !endBad && trimEnd.trim() !== "" && e <= s;
  const clipLen = dur ? Math.max(0, Math.min(e, dur) - s) : trimEnd.trim() ? Math.max(0, e - s) : 0;

  const setRange = (a: number, b: number) => {
    setTrimStart(a > 0 ? formatTimestamp(a) : "");
    setTrimEnd(dur && b >= dur - 0.5 ? "" : formatTimestamp(b));
  };

  const exportSubs = (format: "srt" | "vtt" | "txt") => {
    if (!valid) return;
    const name = (info?.title || "subtitles").replace(/[\\/:*?"<>|]/g, " ").slice(0, 120);
    saveToDisk(subtitlesUrl(url, subLang, format, name));
    toast(format === "txt" ? "exporting clean dialogue text" : `exporting .${format} subtitles`);
  };

  const input = (bad: boolean) =>
    cn(
      "flex-1 min-w-0 h-9 px-3 rounded-lg text-sm bg-white/70 dark:bg-zinc-900/70 border outline-none transition-all tabular-nums",
      bad ? "border-red-400 focus:ring-4 focus:ring-red-500/15" : "border-zinc-200 dark:border-zinc-700 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15"
    );

  return (
    <div className="mt-3 p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 backdrop-blur space-y-5 animate-riseIn">
      <div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-sm font-medium">clip</p>
          <span className="text-[11px] text-zinc-500">
            {loading ? "reading chapters..." : dur ? `full length ${formatTimestamp(dur)}` : "type start and end, e.g. 1:05 or 65"}
          </span>
        </div>
        <div className="flex gap-2">
          <input value={trimStart} onChange={(ev) => setTrimStart(ev.target.value)} placeholder="start" aria-label="clip start" className={input(startBad)} />
          <input value={trimEnd} onChange={(ev) => setTrimEnd(ev.target.value)} placeholder="end" aria-label="clip end" className={input(endBad || orderBad)} />
          {(trimStart || trimEnd) && (
            <button onClick={() => { setTrimStart(""); setTrimEnd(""); }} className="h-9 px-3 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors">
              full
            </button>
          )}
        </div>
        {(startBad || endBad) && <p className="mt-1.5 text-[11px] text-red-500">use seconds or h:mm:ss</p>}
        {orderBad && <p className="mt-1.5 text-[11px] text-red-500">the end has to come after the start</p>}

        {dur > 0 && (
          <div className="mt-4 space-y-2">
            <div className="relative h-2 rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="absolute inset-y-0 rounded-full bg-emerald-500"
                style={{ left: `${(Math.min(s, dur) / dur) * 100}%`, width: `${(Math.max(0, Math.min(e, dur) - Math.min(s, dur)) / dur) * 100}%` }}
              />
            </div>
            <input type="range" min={0} max={dur} step={1} value={Math.min(s, dur)} onChange={(ev) => setRange(Math.min(Number(ev.target.value), Math.min(e, dur) - 1), Math.min(e, dur))} className="w-full accent-emerald-500" aria-label="drag clip start" />
            <input type="range" min={0} max={dur} step={1} value={Math.min(e, dur)} onChange={(ev) => setRange(s, Math.max(Number(ev.target.value), s + 1))} className="w-full accent-emerald-500" aria-label="drag clip end" />
            <p className="text-[11px] text-zinc-500 text-center tabular-nums">
              {formatTimestamp(Math.min(s, dur))} → {formatTimestamp(Math.min(e, dur))} · {formatTimestamp(clipLen)} clip
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[15, 30, 60].map((len) => (
                <button key={len} onClick={() => setRange(s, Math.min(dur, s + len))} className="px-2.5 py-1 rounded-lg text-[11px] bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">
                  {len}s from start
                </button>
              ))}
            </div>
          </div>
        )}

        {info && info.chapters.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] text-zinc-500 mb-1.5">chapters</p>
            <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
              {info.chapters.map((c, i) => {
                const on = Math.abs(s - c.start) < 1 && Math.abs(e - c.end) < 1;
                return (
                  <button
                    key={`${c.start}-${i}`}
                    onClick={() => setRange(c.start, c.end)}
                    className={cn(
                      "w-full flex items-center justify-between gap-3 px-3 py-1.5 rounded-lg text-left text-xs transition-colors",
                      on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    )}
                  >
                    <span className="truncate">{c.title || `chapter ${i + 1}`}</span>
                    <span className="shrink-0 tabular-nums text-zinc-500">{formatTimestamp(c.start)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {infoError && <p className="mt-2 text-[11px] text-zinc-500">{infoError}</p>}
        {!engineOk && valid && <p className="mt-2 text-[11px] text-zinc-500">chapters show up when the engine is online. typed times still work.</p>}
      </div>

      <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">subtitles</p>
            <p className="text-[11px] text-zinc-500">embed them in the video, or grab just the text</p>
          </div>
          <select value={subLang} onChange={(ev) => setSubLang(ev.target.value)} className="h-8 px-2 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700" aria-label="subtitle language">
            {LANGS.map((l) => (
              <option key={l} value={l}>{l === "none" ? "auto / english" : l}</option>
            ))}
          </select>
        </div>
        <label className="flex items-center justify-between gap-3">
          <span className="text-sm text-zinc-600 dark:text-zinc-300">embed in the download</span>
          <Toggle checked={wantSubs} onChange={setWantSubs} label="embed subtitles" />
        </label>
        <div className="grid grid-cols-3 gap-2">
          {([
            ["srt", ".srt"],
            ["vtt", ".vtt"],
            ["txt", "clean text"],
          ] as const).map(([f, label]) => (
            <button
              key={f}
              onClick={() => exportSubs(f)}
              disabled={!valid || !engineOk}
              className="h-9 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-zinc-400">clean text drops the timestamps and repeated lines, handy for quotes and notes.</p>
      </div>
    </div>
  );
}
