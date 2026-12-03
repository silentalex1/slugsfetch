import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { formatBytes, formatSpeed, formatEta, type ServerHealth } from "./api";
import type { BgColors } from "./Background";

export const cn = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export type QueueStatus = "queued" | "waiting" | "processing" | "paused" | "done" | "error" | "cancelled";

export interface QueueItem {
  id: string;
  name: string;
  url: string;
  platform: string;
  kind: string;
  progress: number;
  status: QueueStatus;
  fileUrl?: string;
  filename?: string;
  error?: string;
  speed?: number;
  eta?: number;
  loaded?: number;
  total?: number;
  statusText?: string;
  isLocal?: boolean;
  localFile?: File;
  localName?: string;
  remuxTarget?: string;
  mobile?: boolean;
  saved?: boolean;
  mode?: "auto" | "audio" | "mute";
  quality?: string;
  format?: string;
  startTime?: string;
  endTime?: string;
  subtitles?: boolean;
  subtitleLang?: string;
  retries?: number;
  height?: number | null;
  fps?: number | null;
  customName?: string;
}

export interface QueueActions {
  save: (item: QueueItem) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
  cancel: (id: string) => void;
  remove: (id: string) => void;
  prioritize?: (id: string) => void;
  rename?: (id: string, name: string) => void;
  studio?: (item: QueueItem) => void;
  slowReverb?: (item: QueueItem, speed: number, reverb: number) => void;
}

export const Toggle = memo(function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative w-11 h-6 rounded-full shrink-0 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950",
        checked ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-700"
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ease-out",
          checked && "translate-x-5"
        )}
      />
    </button>
  );
});

export function Segment<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-zinc-800/80 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "px-3 py-1.5 text-sm rounded-[10px] transition-all duration-200",
            value === o.id
              ? "bg-white dark:bg-zinc-950 shadow-sm text-zinc-900 dark:text-white"
              : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface ToastItem {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
}

export const Toasts = memo(function Toasts({ items, onDismiss }: { items: ToastItem[]; onDismiss?: (id: string) => void }) {
  return (
    <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-[60] flex flex-col items-center gap-2 pointer-events-none w-max max-w-[92vw]">
      {items.map((t) => (
        <div
          key={t.id}
          className="flex items-center gap-3 pl-4 pr-1.5 py-1.5 rounded-full bg-zinc-900/95 dark:bg-white/95 text-white dark:text-zinc-900 text-xs font-medium shadow-lg backdrop-blur max-w-full animate-toastIn pointer-events-auto"
        >
          <span className="truncate py-0.5">{t.text}</span>
          {t.action ? (
            <button
              onClick={() => {
                t.action?.run();
                onDismiss?.(t.id);
              }}
              className="shrink-0 px-3 py-1 rounded-full bg-emerald-500 text-white text-[11px] font-semibold hover:bg-emerald-600 transition-colors"
            >
              {t.action.label}
            </button>
          ) : (
            <span className="w-2" />
          )}
        </div>
      ))}
    </div>
  );
});

export const ConfirmDialog = memo(function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "yes",
  cancelLabel = "no",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] grid place-items-center px-4 bg-zinc-950/60 backdrop-blur-sm animate-fadeIn"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm p-5 rounded-2xl border border-red-400/40 bg-white dark:bg-zinc-950 shadow-2xl animate-riseIn"
      >
        <div className="flex items-center gap-2 mb-3">
          <svg className="w-4 h-4 text-red-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01M5 19h14a2 2 0 001.84-2.75L13.74 4a2 2 0 00-3.48 0l-7.1 12.25A2 2 0 005 19z"
            />
          </svg>
          <p className="text-sm font-semibold text-red-500 tracking-wide">{title}</p>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed mb-5">{message}</p>
        <div className="flex gap-2 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-sm transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            onClick={onConfirm}
            className="px-4 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 active:scale-95 text-white text-sm font-medium transition-all duration-150"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
});

export const EngineStatus = memo(function EngineStatus({
  health,
  local,
  waiting,
}: {
  health: ServerHealth | null;
  local?: boolean;
  waiting?: number;
}) {
  const state = !health ? "checking" : health.ok ? (health.serverless ? "serverless" : "online") : "offline";
  return (
    <div
      className={cn(
        "mb-4 flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs leading-relaxed transition-colors duration-300",
        (state === "online" || state === "serverless") && "border-emerald-400/30 bg-emerald-500/[0.07] text-emerald-700 dark:text-emerald-300",
        state === "offline" && "border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        state === "checking" && "border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/50 text-zinc-500"
      )}
      role="status"
    >
      <span className="relative mt-1 flex w-2 h-2 shrink-0">
        {state !== "checking" && (
          <span className={cn("absolute inline-flex w-full h-full rounded-full opacity-60 animate-ping", state === "offline" ? "bg-amber-400" : "bg-emerald-400")} />
        )}
        <span className={cn("relative inline-flex w-2 h-2 rounded-full", state === "offline" ? "bg-amber-500" : state === "checking" ? "bg-zinc-400" : "bg-emerald-500")} />
      </span>
      <span>
        {state === "checking" && "checking the download engine..."}
        {state === "online" && "engine online · downloads start right away"}
        {state === "serverless" && "serverless engine online · youtube downloads run without a server, other sites need the full engine"}
        {state === "offline" &&
          (local ? (
            <>
              the engine isn't running. start it with <span className="font-mono">npm run dev</span>. links you add wait in your ready queue.
            </>
          ) : (
            <>
              engine offline · links you add are saved to your ready queue{waiting ? ` (${waiting} waiting)` : ""} and start on their own when it's back. converting and studio tools still work in your browser.
            </>
          ))}
      </span>
    </div>
  );
});

export const ServerBanner = EngineStatus;

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [render, setRender] = useState(open);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (open) {
      setRender(true);
      const id = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(id);
    }
    setShown(false);
    const t = setTimeout(() => setRender(false), 200);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => panelRef.current?.focus(), 30);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      clearTimeout(t);
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!render) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={cn(
        "fixed inset-0 z-[65] flex items-end sm:items-center justify-center sm:p-6 transition-colors duration-200",
        shown ? "bg-zinc-950/55 backdrop-blur-sm" : "bg-zinc-950/0"
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          "relative w-full flex flex-col max-h-[92vh] sm:max-h-[86vh] rounded-t-3xl sm:rounded-3xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#111413] shadow-2xl outline-none transition-all duration-200 ease-out",
          wide ? "sm:max-w-4xl" : "sm:max-w-2xl",
          shown ? "opacity-100 translate-y-0 sm:scale-100" : "opacity-0 translate-y-6 sm:translate-y-2 sm:scale-[0.98]"
        )}
      >
        <div className="flex items-center justify-between gap-4 px-5 sm:px-6 h-16 border-b border-zinc-200 dark:border-white/[0.08] shrink-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          <div className="flex items-center gap-2">
            <kbd className="hidden sm:inline-flex items-center h-6 px-1.5 rounded-md border border-zinc-200 dark:border-white/10 text-[10px] text-zinc-500 font-sans">esc</kbd>
            <button
              onClick={onClose}
              aria-label="close"
              className="w-9 h-9 grid place-items-center rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/[0.06] active:scale-95 transition-all"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
      </div>
    </div>
  );
}

export const QueueCard = memo(function QueueCard({
  item,
  actions,
  premium,
}: {
  item: QueueItem;
  actions: QueueActions;
  premium?: boolean;
}) {
  const busy = item.status === "processing" || item.status === "queued";
  const waiting = item.status === "waiting";
  const pct = Math.max(item.status === "queued" ? 0 : 2, Math.min(100, item.progress));
  const [reverbOpen, setReverbOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const shownName = item.status === "done" ? item.filename || item.name : item.customName || item.filename || item.name;
  const [draft, setDraft] = useState("");
  const startRename = () => {
    setDraft(shownName.replace(/\.[a-z0-9]{2,5}$/i, ""));
    setRenaming(true);
  };
  const commitRename = () => {
    const v = draft.trim();
    if (v && actions.rename) actions.rename(item.id, v);
    setRenaming(false);
  };
  const [reverbSpeed, setReverbSpeed] = useState(0.8);
  const [reverbAmount, setReverbAmount] = useState(0.35);
  const isAudio =
    item.kind === "audio" ||
    item.mode === "audio" ||
    /\.(mp3|m4a|wav|ogg|opus|flac)$/i.test(item.filename || item.name);

  return (
    <div
      className={cn(
        "p-3.5 rounded-2xl bg-white/70 dark:bg-zinc-900/60 backdrop-blur border transition-colors duration-300",
        item.status === "error"
          ? "border-red-400/40"
          : item.status === "done"
            ? "border-emerald-400/40"
            : "border-zinc-200 dark:border-zinc-800"
      )}
    >
      <div className="flex items-center justify-between text-sm mb-2.5 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-500 capitalize shrink-0">
            {item.platform}
          </span>
          {renaming ? (
            <form
              className="flex items-center gap-1.5 min-w-0 flex-1"
              onSubmit={(e) => {
                e.preventDefault();
                commitRename();
              }}
            >
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value.slice(0, 150))}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setRenaming(false);
                  }
                }}
                aria-label="new name"
                className="min-w-0 flex-1 h-7 px-2 rounded-lg text-sm bg-white dark:bg-[#0c0f0e] border border-emerald-500 outline-none focus:ring-4 focus:ring-emerald-500/15"
              />
              <button type="submit" className="shrink-0 h-7 px-2.5 rounded-lg bg-emerald-500 text-white text-xs font-medium">
                save
              </button>
            </form>
          ) : (
            <span className="truncate" title={shownName}>
              {shownName}
            </span>
          )}
        </div>
        <span
          className={cn(
            "text-xs shrink-0 flex items-center gap-1.5",
            item.status === "done" && "text-emerald-600 dark:text-emerald-400",
            item.status === "error" && "text-red-500",
            item.status === "cancelled" && "text-zinc-400",
            (item.status === "paused" || waiting) && "text-amber-500",
            busy && "text-zinc-500"
          )}
        >
          {waiting && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />}
          {item.status === "processing" && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
          {item.statusText || item.status}
        </span>
      </div>

      {item.error && <p className="text-xs text-red-500 mb-2 break-words leading-relaxed">{item.error}</p>}

      <div className="h-1.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 overflow-hidden">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500 ease-out",
            item.status === "error"
              ? "bg-red-500"
              : item.status === "done"
                ? "bg-emerald-500"
                : item.status === "paused" || waiting
                  ? "bg-amber-400"
                  : "bg-gradient-to-r from-emerald-400 to-emerald-500"
          )}
          style={{ width: `${pct}%` }}
        />
      </div>

      {(item.status === "processing" || item.status === "done") && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-zinc-500 tabular-nums">
          <span>{item.progress}%</span>
          {item.total != null && item.total > 0 && (
            <span>
              {item.status === "done"
                ? formatBytes(item.total)
                : `${formatBytes(item.loaded)} / ${formatBytes(item.total)}`}
            </span>
          )}
          {item.status === "processing" && item.speed != null && item.speed > 0 && <span>{formatSpeed(item.speed)}</span>}
          {item.status === "processing" && item.eta != null && item.eta > 0 && <span>eta {formatEta(item.eta)}</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mt-2.5">
        {item.status === "done" && (
          <>
            <button
              onClick={() => actions.save(item)}
              className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white text-xs font-medium transition-all duration-150"
            >
              {item.saved ? "save again" : "save"}
            </button>
            {actions.studio && (
              <button
                onClick={() => actions.studio?.(item)}
                className="px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 transition-colors"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19a3 3 0 11-6 0 3 3 0 016 0zm12-3a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                open in studio
              </button>
            )}
            {isAudio && actions.slowReverb && (
              <button
                onClick={() => setReverbOpen((v) => !v)}
                className={cn(
                  "px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-all duration-150",
                  reverbOpen
                    ? "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400 ring-1 ring-fuchsia-500/40"
                    : "bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300"
                )}
              >
                slow + reverb
                {!premium && (
                  <svg className="w-3 h-3 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <rect x="5" y="10" width="14" height="10" rx="2" strokeWidth={2} />
                    <path strokeLinecap="round" strokeWidth={2} d="M8 10V7a4 4 0 018 0v3" />
                  </svg>
                )}
              </button>
            )}
            <button
              onClick={() => actions.remove(item.id)}
              className="px-3 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-xs transition-colors"
            >
              dismiss
            </button>
            {item.saved && <span className="text-[10px] text-emerald-600 dark:text-emerald-400">sent to your downloads</span>}
          </>
        )}
        {actions.rename && !renaming && item.status !== "processing" && item.status !== "cancelled" && item.status !== "error" && (
          <button onClick={startRename} className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:underline">
            rename
          </button>
        )}
        {(item.status === "queued" || waiting) && actions.prioritize && (
          <button onClick={() => actions.prioritize?.(item.id)} className="text-xs text-sky-600 dark:text-sky-400 hover:underline">
            move to front
          </button>
        )}
        {waiting && (
          <button onClick={() => actions.cancel(item.id)} className="text-xs text-zinc-400 hover:text-red-500 transition-colors">
            cancel
          </button>
        )}
        {busy && (
          <>
            <button onClick={() => actions.pause(item.id)} className="text-xs text-amber-600 dark:text-amber-400 hover:underline">
              pause
            </button>
            <button onClick={() => actions.cancel(item.id)} className="text-xs text-zinc-400 hover:text-red-500 transition-colors">
              cancel
            </button>
          </>
        )}
        {item.status === "paused" && (
          <>
            <button onClick={() => actions.resume(item.id)} className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline">
              resume
            </button>
            <button onClick={() => actions.cancel(item.id)} className="text-xs text-zinc-400 hover:text-red-500 transition-colors">
              cancel
            </button>
          </>
        )}
        {(item.status === "error" || item.status === "cancelled") && (
          <>
            {(item.url.startsWith("http") || item.localFile) && (
              <button onClick={() => actions.resume(item.id)} className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline">
                try again
              </button>
            )}
            <button
              onClick={() => actions.remove(item.id)}
              className="text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors"
            >
              remove
            </button>
          </>
        )}
      </div>

      {reverbOpen && item.status === "done" && isAudio && actions.slowReverb && (
        <div className="mt-3 p-3 rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/5 dark:bg-fuchsia-500/10 space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300">speed</p>
              <span className="text-[10px] text-zinc-400 tabular-nums">{Math.round(reverbSpeed * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1}
              step={0.05}
              value={reverbSpeed}
              onChange={(e) => setReverbSpeed(Number(e.target.value))}
              className="w-full h-1.5 accent-fuchsia-500"
              aria-label="slowdown speed"
            />
            <div className="flex justify-between text-[9px] text-zinc-400">
              <span>slower</span>
              <span>normal</span>
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300">reverb</p>
              <span className="text-[10px] text-zinc-400 tabular-nums">{Math.round(reverbAmount * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={reverbAmount}
              onChange={(e) => setReverbAmount(Number(e.target.value))}
              className="w-full h-1.5 accent-fuchsia-500"
              aria-label="reverb amount"
            />
            <div className="flex justify-between text-[9px] text-zinc-400">
              <span>dry</span>
              <span>wet</span>
            </div>
          </div>
          <button
            onClick={() => {
              actions.slowReverb?.(item, reverbSpeed, reverbAmount);
              setReverbOpen(false);
            }}
            className="w-full h-8 rounded-lg bg-fuchsia-500 hover:bg-fuchsia-600 active:scale-[0.98] text-white text-xs font-medium transition-all"
          >
            {premium ? "make slowed + reverb" : "premium only · donate to unlock"}
          </button>
        </div>
      )}
    </div>
  );
});

export const QueuePanel = memo(function QueuePanel({
  queue,
  actions,
  onClearDone,
  onPauseAll,
  onResumeAll,
  title = "processing queue",
  premium,
}: {
  queue: QueueItem[];
  actions: QueueActions;
  onClearDone: () => void;
  onPauseAll?: () => void;
  onResumeAll?: () => void;
  title?: string;
  premium?: boolean;
}) {
  if (queue.length === 0) return null;
  const active = queue.filter((i) => i.status === "processing" || i.status === "queued").length;
  const waiting = queue.filter((i) => i.status === "waiting").length;
  const paused = queue.filter((i) => i.status === "paused").length;

  return (
    <div id="queue-section" className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <svg className="w-4 h-4 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" opacity=".25" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v6l2 3" />
          </svg>
          {title}
          <span className="text-xs text-zinc-400 font-normal">
            {active} active{waiting ? ` · ${waiting} waiting` : ""}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {onPauseAll && active > 0 && (
            <button onClick={onPauseAll} className="text-xs text-amber-600 dark:text-amber-400 hover:underline">
              pause all
            </button>
          )}
          {onResumeAll && paused > 0 && (
            <button onClick={onResumeAll} className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline">
              resume all
            </button>
          )}
          <button onClick={onClearDone} className="text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors">
            clear done
          </button>
        </div>
      </div>
      <div className="space-y-2">
        {queue.map((item) => (
          <QueueCard key={item.id} item={item} actions={actions} premium={premium} />
        ))}
      </div>
    </div>
  );
});

export const NavButton = memo(function NavButton({
  label,
  current,
  onClick,
  icon,
}: {
  label: string;
  current: boolean;
  onClick: () => void;
  icon: ReactNode;
}) {
  return (
    <div className="group relative">
      <button
        onClick={onClick}
        aria-label={label}
        className={cn(
          "p-2.5 rounded-xl transition-all duration-200",
          current
            ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
            : "text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200"
        )}
      >
        {icon}
      </button>
      <span
        className={cn(
          "pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-50",
          "px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap",
          "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 shadow-lg",
          "opacity-0 -translate-x-1 transition-all duration-200 ease-out",
          "group-hover:opacity-100 group-hover:translate-x-0"
        )}
      >
        {label}
      </span>
    </div>
  );
});

const NAV_ICONS: Record<string, ReactNode> = {
  save: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
    </svg>
  ),
  remux: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  ),
  studio: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19a3 3 0 11-6 0 3 3 0 016 0zm12-3a3 3 0 11-6 0 3 3 0 016 0zM9 10l12-3" />
    </svg>
  ),
  history: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  settings: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  ),
  donate: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
    </svg>
  ),
  updates: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 01-2 2v11a2 2 0 012 2h11a2 2 0 012-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
    </svg>
  ),
  about: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
};

export const SideNav = memo(function SideNav({
  page,
  onNavigate,
}: {
  page: string;
  onNavigate: (p: string) => void;
}) {
  const top = [
    ["save", "save"],
    ["remux", "remux"],
    ["studio", "studio"],
    ["history", "history"],
  ];
  const bottom = [
    ["settings", "settings"],
    ["donate", "donation"],
    ["updates", "updates"],
    ["about", "about"],
  ];

  return (
    <aside className="hidden lg:flex lg:flex-col lg:items-center lg:py-3 lg:bg-zinc-100/90 dark:lg:bg-zinc-950/90 lg:backdrop-blur lg:border-r lg:border-zinc-200 dark:lg:border-zinc-800 lg:z-40 lg:w-14 lg:fixed lg:top-0 lg:left-0 lg:h-full">
      {top.map(([id, label]) => (
        <NavButton key={id} label={label} current={page === id} onClick={() => onNavigate(id)} icon={NAV_ICONS[id]} />
      ))}
      <div className="flex-1" />
      {bottom.map(([id, label]) => (
        <NavButton key={id} label={label} current={page === id} onClick={() => onNavigate(id)} icon={NAV_ICONS[id]} />
      ))}
    </aside>
  );
});

export const BgCustomizer = memo(function BgCustomizer({
  bg,
  setBg,
  defaultBg,
  open,
  setOpen,
}: {
  bg: BgColors;
  setBg: (fn: BgColors | ((b: BgColors) => BgColors)) => void;
  defaultBg: BgColors;
  open: boolean;
  setOpen: (fn: boolean | ((v: boolean) => boolean)) => void;
}) {
  const presets: BgColors[] = [
    { c1: "#34d399", c2: "#60a5fa", c3: "#e879f9" },
    { c1: "#f87171", c2: "#fbbf24", c3: "#a78bfa" },
    { c1: "#22d3ee", c2: "#2dd4bf", c3: "#84cc16" },
    { c1: "#f472b6", c2: "#c084fc", c3: "#818cf8" },
    { c1: "#fb923c", c2: "#ef4444", c3: "#f59e0b" },
    { c1: "#94a3b8", c2: "#64748b", c3: "#475569" },
  ];

  return (
    <div className="fixed bottom-6 right-2 z-50 flex flex-col items-end">
      <div
        className={cn(
          "origin-bottom-right transition-all duration-200 ease-out mb-3",
          open ? "scale-100 opacity-100 pointer-events-auto" : "scale-90 opacity-0 pointer-events-none absolute bottom-14 right-0"
        )}
      >
        <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur shadow-xl w-64">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-medium">background</p>
            <button onClick={() => setBg(defaultBg)} className="text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300">
              reset
            </button>
          </div>
          <div className="space-y-2.5">
            {([["c1", "blob 1 color"], ["c2", "blob 2 color"], ["c3", "blob 3 color"]] as const).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">{label}</span>
                <input
                  type="color"
                  value={bg[key]}
                  onChange={(e) => setBg((b) => ({ ...b, [key]: e.target.value }))}
                  className="w-8 h-8 rounded-md border border-zinc-200 dark:border-zinc-700 bg-transparent cursor-pointer"
                  title={label}
                />
              </div>
            ))}
          </div>
          <p className="text-[10px] text-zinc-400 mt-3 mb-1.5">presets</p>
          <div className="flex gap-1.5 flex-wrap">
            {presets.map((p, i) => (
              <button
                key={i}
                onClick={() => setBg(p)}
                className="w-6 h-6 rounded-full border border-white/40 dark:border-zinc-700 hover:scale-110 transition-transform"
                style={{ background: `linear-gradient(135deg, ${p.c1}, ${p.c2}, ${p.c3})` }}
                aria-label={`preset ${i + 1}`}
              />
            ))}
          </div>
        </div>
      </div>
      <button
        onClick={() => setOpen((s) => !s)}
        className="w-11 h-11 rounded-full bg-white/90 dark:bg-zinc-950/90 border border-zinc-200 dark:border-zinc-800 backdrop-blur shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
        aria-label="customize background"
      >
        <svg className="w-5 h-5 text-zinc-600 dark:text-zinc-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.828a2 2 0 010 2.829l-8.486 8.485M7 17h.01"
          />
        </svg>
      </button>
    </div>
  );
});

export function MobileNav({
  page,
  onNavigate,
}: {
  page: string;
  onNavigate: (p: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const items: [string, string][] = [
    ["save", "save"],
    ["remux", "remux"],
    ["studio", "studio"],
    ["history", "history"],
    ["settings", "settings"],
    ["donate", "donation"],
    ["updates", "updates"],
    ["about", "about"],
  ];
  const nav = (p: string) => {
    onNavigate(p);
    setOpen(false);
  };
  return (
    <div className="lg:hidden fixed bottom-4 left-4 z-40">
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute bottom-14 left-0 z-50 w-44 max-w-[calc(100vw-5rem)] rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur shadow-xl overflow-hidden">
            {items.map(([it, label], i) => (
              <button
                key={it}
                onClick={() => nav(it)}
                className={cn(
                  "w-full text-left px-4 py-2.5 transition-colors",
                  i > 0 && "border-t border-zinc-100 dark:border-zinc-800/60",
                  page === it
                    ? "bg-zinc-100 dark:bg-zinc-800"
                    : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                )}
              >
                <span
                  className={cn(
                    "block text-sm",
                    page === it
                      ? "font-semibold text-zinc-900 dark:text-zinc-50"
                      : "font-medium text-zinc-700 dark:text-zinc-300"
                  )}
                >
                  {label}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <button
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "relative z-50 w-11 h-11 rounded-full border shadow-lg flex items-center justify-center text-lg font-bold tracking-tighter transition-all active:scale-95",
          open
            ? "bg-zinc-900 text-white border-zinc-900 dark:bg-white dark:text-zinc-900 dark:border-white"
            : "bg-white/95 dark:bg-zinc-950/95 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 backdrop-blur"
        )}
        aria-label="menu"
        aria-expanded={open}
      >
        =
      </button>
    </div>
  );
}
