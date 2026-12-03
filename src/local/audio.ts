let sharedCtx: AudioContext | null = null;

export function audioContext(): AudioContext {
  if (!sharedCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

export async function decodeAudio(file: Blob): Promise<AudioBuffer> {
  const data = await file.arrayBuffer();
  try {
    return await audioContext().decodeAudioData(data.slice(0));
  } catch {
    throw new Error("this browser can't read that audio file, try wav, mp3, ogg or m4a");
  }
}

export function peaks(buffer: AudioBuffer, count: number): number[] {
  const ch = buffer.getChannelData(0);
  const size = Math.max(1, Math.floor(ch.length / count));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    let max = 0;
    const start = i * size;
    const end = Math.min(ch.length, start + size);
    for (let j = start; j < end; j += 16) {
      const v = Math.abs(ch[j]);
      if (v > max) max = v;
    }
    out.push(max);
  }
  return out;
}

export function sliceLoop(buffer: AudioBuffer, start: number, end: number, crossfadeSec: number): AudioBuffer {
  const rate = buffer.sampleRate;
  const s = Math.max(0, Math.floor(start * rate));
  const e = Math.min(buffer.length, Math.floor(end * rate));
  const len = Math.max(1, e - s);
  const fade = Math.min(Math.floor(crossfadeSec * rate), Math.floor(len / 2));
  const outLen = Math.max(1, len - fade);
  const out = audioContext().createBuffer(buffer.numberOfChannels, outLen, rate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < outLen; i++) dst[i] = src[s + i];
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      const head = src[s + i];
      const tail = src[s + outLen + i];
      dst[i] = head * Math.sqrt(t) + tail * Math.sqrt(1 - t);
    }
  }
  return out;
}

export function encodeWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels;
  const rate = buffer.sampleRate;
  const frames = buffer.length;
  const bytes = 44 + frames * channels * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const write = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

export function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00.0";
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 4000);
}
