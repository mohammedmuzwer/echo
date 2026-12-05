import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import "./pipeline.css";
import "./knowledge.css";
import "./vsl.css";

// VSL (server/src/routes/vsl.js; the user's ask, 6 Dec 2026): each day's funnels — name, offer
// price, ad spend, paid and free leads — typed in and kept day by day, and the "VSL · Daily
// Performance" report drawn from them, as the user's VSL_Daily_Report_v2 page had it (the same
// look). Screenshot mode shows the report alone, to screenshot or print; Copy image puts it on
// the clipboard as a picture. For the Super Admin and the Managers.

type Funnel = { name: string; price: number | null; spend: number; paid: number; free: number };
// as typed: blank is 0
type Draft = { name: string; price: string; spend: string; paid: string; free: string };
type DayTotal = { day: string; spend: number; paid: number; free: number };
type Data = {
  ready: boolean; error?: string; day: string; funnels: Funnel[] | null; savedAt: string | null; savedBy: string | null;
  before: { day: string; funnels: Funnel[] } | null; days: DayTotal[];
};
type Status = "idle" | "fresh" | "dirty" | "saving" | "saved" | "error";

// The report's own look (the user's page), the same on screen, in Screenshot mode and in the copied
// image, light or dark: one block of CSS, so the image (an SVG of the report) carries it too. It sizes
// itself by its own width, not the screen's.
const REPORT_CSS = `
.vsr{box-sizing:border-box;background:#fff;color:#242c32;font:14px Arial,Helvetica,sans-serif;border:1px solid #e4e8ea;border-radius:12px;padding:18px;container-type:inline-size}
.vsr *{box-sizing:border-box}
.vsr-hd{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px}
.vsr-hd h1{font-size:24px;line-height:1.2;color:#07515e;margin:0;font-weight:700}
.vsr-hd small{color:#79858b;font-size:12px;white-space:nowrap}
.vsr-t{border-radius:6px;overflow:hidden}
.vsr-r{display:grid;grid-template-columns:1.4fr 1fr 1.5fr .8fr;align-items:center;gap:12px;padding:13px 10px;border-bottom:1px solid #e5eaec}
.vsr-r>div:last-child{text-align:right}
.vsr-h{background:#07515e;color:#fff;font-size:12px;padding:11px 10px;border:0}
.vsr-tot{background:#e7eff0;border:0}
.vsr-c,.vsr-m,.vsr-cpl{font-weight:600;overflow-wrap:anywhere}
.vsr-sub{display:block;font-size:12px;color:#79858b;margin-top:5px;font-weight:400}
.vsr-ll{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 5px}
.vsr-paid,.vsr-free{white-space:nowrap}
.vsr-paid{color:#16804a;font-size:24px;font-weight:700}
.vsr-free{color:#b87510;font-size:16px;font-weight:600}
.vsr-ll small{font-size:11px;color:inherit;font-weight:400}
.vsr-bar{height:5px;background:#e4e8e9;border-radius:5px;overflow:hidden;display:flex;margin-top:7px}
.vsr-bar i{background:#16804a}.vsr-bar b{background:#f5a000}
.vsr-lg{text-align:center;color:#79858b;font-size:11px;margin-top:12px}
.vsr-empty{padding:22px 10px;color:#79858b;text-align:center}
@container (max-width:550px){
  .vsr-hd h1{font-size:18px}
  .vsr-r{gap:6px;padding:11px 6px;grid-template-columns:1.15fr 1fr 1.35fr .8fr;font-size:11px}
  .vsr-h{font-size:10px}.vsr-sub{font-size:10px}.vsr-paid{font-size:20px}.vsr-free{font-size:13px}.vsr-ll small{font-size:9px}
}`;

const todayIST = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const realDay = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const num = (v: string) => Math.max(0, Number(v) || 0);
const whole = (v: string) => Math.floor(num(v));
const money = (v: number, d = 0) => "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
// "2026-12-03" → "03 Dec 2026", as the report shows it
const longDay = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const shortDay = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const time12 = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
const errText = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);

const toDraft = (f: Funnel): Draft => ({
  name: f.name, price: f.price == null ? "" : String(f.price),
  spend: f.spend ? String(f.spend) : "", paid: f.paid ? String(f.paid) : "", free: f.free ? String(f.free) : "",
});
const toFunnel = (d: Draft): Funnel => ({
  name: d.name.trim().slice(0, 60), price: d.price.trim() === "" ? null : num(d.price),
  spend: Math.round(num(d.spend) * 100) / 100, paid: whole(d.paid), free: whole(d.free),
});
// a day with nothing saved yet, and no day before it either: the user's two funnels, at zero
const STARTERS: Draft[] = [
  { name: "MHS Funnel", price: "199", spend: "", paid: "", free: "" },
  { name: "MHS Retarget", price: "199", spend: "", paid: "", free: "" },
];

// One line of the report: a funnel, or the total
function ReportRow({ name, price, spend, paid, free, total }: { name: string; price?: number | null; spend: number; paid: number; free: number; total?: boolean }) {
  const n = paid + free, ratio = n ? (paid / n) * 100 : 0;
  return (
    <div className={"vsr-r" + (total ? " vsr-tot" : "")}>
      <div className="vsr-c">{name}{!total && price != null && price > 0 && <span className="vsr-sub">{money(price, Number.isInteger(price) ? 0 : 2)}</span>}</div>
      <div className="vsr-m">{money(spend, Number.isInteger(spend) ? 0 : 2)}<span className="vsr-sub">{n ? money(spend / n, 2) : "—"}/opt-in</span></div>
      <div>
        <div className="vsr-ll"><span className="vsr-paid">{paid} <small>Paid</small></span><span className="vsr-free">{free} <small>Free</small></span></div>
        <span className="vsr-sub">{n} total opt-ins</span>
        <div className="vsr-bar"><i style={{ width: `${ratio}%` }} /><b style={{ width: `${n ? 100 - ratio : 0}%` }} /></div>
      </div>
      <div className="vsr-cpl">{paid ? money(spend / paid, 2) : "—"}</div>
    </div>
  );
}

function VslReport({ day, rows, refEl }: { day: string; rows: Draft[]; refEl?: Ref<HTMLDivElement> }) {
  const list = rows.map(toFunnel);
  const t = list.reduce((a, f) => ({ spend: a.spend + f.spend, paid: a.paid + f.paid, free: a.free + f.free }), { spend: 0, paid: 0, free: 0 });
  return (
    <div className="vsr" ref={refEl}>
      <div className="vsr-hd"><h1>VSL · Daily Performance</h1><small>{longDay(day)}</small></div>
      <div className="vsr-t">
        <div className="vsr-r vsr-h"><div>Campaign</div><div>Spend</div><div>Leads</div><div>Paid CPL</div></div>
        {list.length ? (
          <>
            {list.map((f, i) => <ReportRow key={i} name={f.name || "Untitled funnel"} price={f.price} spend={f.spend} paid={f.paid} free={f.free} />)}
            <ReportRow name="Total" spend={Math.round(t.spend * 100) / 100} paid={t.paid} free={t.free} total />
          </>
        ) : <div className="vsr-empty">No funnels for this day.</div>}
      </div>
      <div className="vsr-lg"><span style={{ color: "#16804a" }}>●</span> Paid leads &nbsp; <span style={{ color: "#f5a000" }}>●</span> Free leads</div>
    </div>
  );
}

// The report as a PNG, drawn at a fixed width (an SVG of the report's own markup and CSS, onto a canvas)
async function reportPng(el: HTMLElement, width = 760): Promise<Blob> {
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px`;
  const style = document.createElement("style");
  style.textContent = REPORT_CSS;
  box.append(style, el.cloneNode(true));
  document.body.append(box);
  const height = Math.ceil((box.lastChild as HTMLElement).getBoundingClientRect().height);
  box.remove();
  const markup = new XMLSerializer().serializeToString(el);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">`
    + `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px"><style>${REPORT_CSS}</style>${markup}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  const scale = 2, canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("no image"))), "image/png"));
}

export function VslPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("day");
  const day = realDay(asked) ? asked! : todayIST();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Draft[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [saved, setSaved] = useState<{ at: string | null; by: string | null }>({ at: null, by: null });
  const [fromDay, setFromDay] = useState<string | null>(null);
  const [shot, setShot] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const shotRef = useRef<HTMLDivElement>(null);
  // typed and not yet sent: it saves a moment after the last key, or at once on leaving the day
  const pending = useRef<{ day: string; rows: Draft[] } | null>(null);
  const timer = useRef<number | null>(null);
  // the day on screen: an answer that comes back after a move to another day changes nothing there
  const shown = useRef(day);
  shown.current = day;

  const save = useCallback(async (d: string, list: Draft[]) => {
    setStatus("saving");
    try {
      const r = await api<{ day: string; funnels: Funnel[]; savedAt: string | null; savedBy: string | null }>(`/vsl/${d}`, {
        method: "PUT", body: JSON.stringify({ funnels: list.map(toFunnel) }),
      });
      const t = r.funnels.reduce((a, f) => ({ spend: a.spend + f.spend, paid: a.paid + f.paid, free: a.free + f.free }), { spend: 0, paid: 0, free: 0 });
      setData((x) => x && {
        ...x,
        days: [...x.days.filter((y) => y.day !== d), ...(r.funnels.length ? [{ day: d, ...t }] : [])].sort((a, b) => b.day.localeCompare(a.day)),
      });
      if (pending.current || d !== shown.current) return; // more typed meanwhile, or another day open now
      setStatus("saved");
      setSaved({ at: r.savedAt, by: r.savedBy });
      setFromDay(null);
    } catch (e) {
      if (d === shown.current) setStatus("error");
      toast.error(errText(e, "Couldn't save the day's numbers. Check your connection and type again."));
    }
  }, []);
  const flush = useCallback(() => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    const p = pending.current;
    pending.current = null;
    if (p) void save(p.day, p.rows);
  }, [save]);

  const load = useCallback(async (d: string) => {
    try {
      const r = await api<Data>(`/vsl?day=${d}`);
      if (d !== shown.current) return; // moved on to another day meanwhile
      setData(r);
      setError(r.ready ? null : r.error ?? "The VSL page needs a database update first.");
      if (!r.ready) return;
      setSaved({ at: r.savedAt, by: r.savedBy });
      if (r.funnels) { setRows(r.funnels.map(toDraft)); setFromDay(null); setStatus("idle"); return; }
      // a new day: the latest day's funnels, their numbers blank
      setRows(r.before ? r.before.funnels.map((f) => ({ ...toDraft(f), spend: "", paid: "", free: "" })) : STARTERS);
      setFromDay(r.before?.day ?? null);
      setStatus("fresh");
    } catch (e) {
      if (d === shown.current) setError(errText(e, "Couldn't load the VSL page."));
    }
  }, []);
  useEffect(() => { void load(day); }, [day, load]);
  // leaving the page, or the tab, with numbers not yet sent
  useEffect(() => () => flush(), [flush]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current) { flush(); e.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [flush]);

  const edit = (next: Draft[]) => {
    setRows(next);
    setStatus("dirty");
    pending.current = { day, rows: next };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 700);
  };
  const setField = (i: number, k: keyof Draft, v: string) => edit(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const goDay = (d: string) => {
    if (!realDay(d) || d === day) return;
    flush();
    setParams({ day: d });
  };

  // Screenshot mode: the report alone on a plain page (Esc goes back)
  useEffect(() => {
    if (!shot) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setShot(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [shot]);
  const print = () => {
    setShot(true);
    const root = document.documentElement;
    root.classList.add("vsl-print");
    const done = () => { root.classList.remove("vsl-print"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.setTimeout(() => window.print(), 80);
  };
  const copyImage = async () => {
    const el = shotRef.current ?? reportRef.current;
    if (!el) return;
    try {
      const png = await reportPng(el);
      if (!navigator.clipboard || typeof ClipboardItem === "undefined") throw new Error("no clipboard");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      toast.success("The report is copied as a picture. Paste it in WhatsApp or anywhere.");
    } catch {
      toast.error("Couldn't copy the picture here. Use Download image, or Screenshot mode and take a screenshot.");
    }
  };
  const downloadImage = async () => {
    const el = shotRef.current ?? reportRef.current;
    if (!el) return;
    try {
      const url = URL.createObjectURL(await reportPng(el));
      const a = document.createElement("a");
      a.href = url;
      a.download = `VSL Daily Performance ${day}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      toast.error("Couldn't make the picture here. Use Screenshot mode and take a screenshot.");
    }
  };

  if (error && (!data || !data.ready)) {
    return <div className="pp vsl"><div className="pp-card vsl-msg"><b>VSL</b><p>{error}</p></div></div>;
  }
  if (!data) return <div className="pp vsl"><div className="pp-card vsl-msg pp-faint">Loading…</div></div>;

  const statusWords = status === "saving" ? "Saving…"
    : status === "dirty" ? "Saving in a moment…"
    : status === "error" ? "Not saved. Type again to retry."
    : status === "fresh" ? (fromDay ? `Nothing saved for this day yet. The funnels from ${shortDay(fromDay)} are ready: type the numbers and it saves itself.` : "Nothing saved for this day yet: type the numbers and it saves itself.")
    : saved.at ? `Saved ${time12(saved.at)}${saved.by ? ` by ${saved.by}` : ""}` : "";
  const recent = data.days.slice(0, 14);

  return (
    <div className="pp vsl">
      <style>{REPORT_CSS}</style>
      <div className="pp-top">
        <div className="pp-title"><h1>VSL</h1><span>Each day's funnels: spend, paid and free leads, and the cost per lead</span></div>
        <span className="pp-grow" />
        <div className="vsl-days">
          <button type="button" className="kh-btn sm" aria-label="The day before" onClick={() => goDay(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10))}>‹</button>
          <input className="kh-in" type="date" value={day} max={todayIST()} aria-label="Report date" onChange={(e) => goDay(e.target.value)} />
          <button type="button" className="kh-btn sm" aria-label="The day after" disabled={day >= todayIST()} onClick={() => goDay(new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10))}>›</button>
          {day !== todayIST() && <button type="button" className="kh-btn sm" onClick={() => goDay(todayIST())}>Today</button>}
        </div>
      </div>

      <div className="vsl-grid">
        <div className="vsl-side">
          <section className="pp-card vsl-card">
            <div className="vsl-cardhd">
              <h2>Daily inputs</h2>
              <span className={"vsl-status " + status} role="status">{statusWords}</span>
            </div>
            <div className="vsl-fields">
              <div className="vsl-frow vsl-fhead" aria-hidden="true"><span>Funnel</span><span>Price (₹)</span><span>Spend (₹)</span><span>Paid leads</span><span>Free leads</span><span /></div>
              {rows.map((r, i) => (
                <div className="vsl-frow" key={i}>
                  <label className="vsl-f name"><span className="vsl-cap">Funnel</span>
                    <input className="kh-in" value={r.name} maxLength={60} placeholder="Funnel name" aria-label="Funnel name" onChange={(e) => setField(i, "name", e.target.value)} />
                  </label>
                  <label className="vsl-f"><span className="vsl-cap">Price ₹</span>
                    <input className="kh-in" type="number" min={0} step="1" inputMode="decimal" placeholder="—" aria-label={`Price of ${r.name || "this funnel"}`} value={r.price} onChange={(e) => setField(i, "price", e.target.value)} />
                  </label>
                  <label className="vsl-f"><span className="vsl-cap">Spend ₹</span>
                    <input className="kh-in" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0" aria-label={`Spend on ${r.name || "this funnel"}`} value={r.spend} onChange={(e) => setField(i, "spend", e.target.value)} />
                  </label>
                  <label className="vsl-f"><span className="vsl-cap">Paid</span>
                    <input className="kh-in" type="number" min={0} step="1" inputMode="numeric" placeholder="0" aria-label={`Paid leads on ${r.name || "this funnel"}`} value={r.paid} onChange={(e) => setField(i, "paid", e.target.value)} />
                  </label>
                  <label className="vsl-f"><span className="vsl-cap">Free</span>
                    <input className="kh-in" type="number" min={0} step="1" inputMode="numeric" placeholder="0" aria-label={`Free leads on ${r.name || "this funnel"}`} value={r.free} onChange={(e) => setField(i, "free", e.target.value)} />
                  </label>
                  <button type="button" className="vsl-x" title="Remove this funnel" aria-label={`Remove ${r.name || "this funnel"}`} onClick={() => edit(rows.filter((_, j) => j !== i))}>×</button>
                </div>
              ))}
            </div>
            <div className="vsl-acts">
              <button type="button" className="kh-btn sm" disabled={rows.length >= 30} onClick={() => edit([...rows, { name: "New funnel", price: rows[rows.length - 1]?.price ?? "199", spend: "", paid: "", free: "" }])}>+ Add funnel</button>
              <span className="pp-grow" />
              <button type="button" className="kh-btn sm pri" onClick={() => setShot(true)}>Screenshot mode</button>
              <button type="button" className="kh-btn sm" onClick={copyImage}>Copy image</button>
              <button type="button" className="kh-btn sm" onClick={print}>Print</button>
            </div>
          </section>

          {recent.length > 0 && (
            <section className="pp-card vsl-card">
              <div className="vsl-cardhd"><h2>Saved days</h2><span className="pp-faint">{data.days.length > 14 ? `latest 14 of ${data.days.length}` : data.days.length}</span></div>
              <div className="vsl-hist">
                {recent.map((d) => (
                  <button type="button" key={d.day} className={"vsl-hrow" + (d.day === day ? " on" : "")} onClick={() => goDay(d.day)} aria-current={d.day === day ? "date" : undefined}>
                    <b>{shortDay(d.day)}</b>
                    <span>{money(d.spend, Number.isInteger(d.spend) ? 0 : 2)}</span>
                    <span><i className="g">{d.paid}</i> paid · <i className="a">{d.free}</i> free</span>
                    <span className="pp-faint">{d.paid ? `${money(d.spend / d.paid, 0)} CPL` : "—"}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="vsl-preview">
          <VslReport day={day} rows={rows} refEl={reportRef} />
        </div>
      </div>

      {shot && (
        <div className="vsl-shot" role="dialog" aria-modal="true" aria-label="Screenshot mode">
          <div className="vsl-shotbar">
            <button type="button" className="vsl-shotbtn" onClick={() => setShot(false)}>← Back to editing</button>
            <span className="vsl-shothint">Take a screenshot of the report, or</span>
            <button type="button" className="vsl-shotbtn" onClick={copyImage}>Copy image</button>
            <button type="button" className="vsl-shotbtn" onClick={downloadImage}>Download image</button>
          </div>
          <div className="vsl-shotpage">
            <VslReport day={day} rows={rows} refEl={shotRef} />
          </div>
        </div>
      )}
    </div>
  );
}
