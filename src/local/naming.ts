export interface NameFields {
  title?: string;
  platform?: string;
  res?: string;
  fps?: number | null;
  format?: string;
  artist?: string;
  date?: Date;
}

export const DEFAULT_TEMPLATE = "{title}";

export const TEMPLATE_TOKENS = ["{title}", "{platform}", "{res}", "{fps}", "{format}", "{date}"] as const;

function clean(v: string) {
  return v
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function applyTemplate(template: string, f: NameFields): string {
  const d = f.date || new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const values: Record<string, string> = {
    title: clean(f.title || "download"),
    platform: clean(f.platform || "web"),
    res: clean(f.res || ""),
    fps: f.fps ? `${Math.round(f.fps)}fps` : "",
    format: clean(f.format || ""),
    date,
  };
  const out = (template || DEFAULT_TEMPLATE)
    .replace(/\{(title|platform|res|fps|format|date)\}/gi, (_, k: string) => values[k.toLowerCase()] || "")
    .replace(/([_\-. ])\1+/g, "$1")
    .replace(/^[_\-. ]+|[_\-. ]+$/g, "");
  return clean(out).slice(0, 150) || values.title || "download";
}

export function stripExt(name: string) {
  return name.replace(/\.[a-z0-9]{2,5}$/i, "");
}

export function extOf(name: string) {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name);
  return m ? m[1].toLowerCase() : "";
}

export function titleFromServerName(name: string) {
  return stripExt(name).replace(/^[0-9a-f-]{8,}__/i, "");
}
