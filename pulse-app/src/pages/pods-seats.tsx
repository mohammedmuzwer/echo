import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

// Pods › Table (the user's ask, 4 Dec 2026, from their floor plan): the office as it is, three
// long tables of four (two chairs a side) and two single desks, with each person in their chair,
// ringed in their pod's colour for the month shown. Pick a pod and its people's chairs and tables
// light up, the rest fade. The Admins and the Super Admin click a chair to seat someone (they leave
// any other chair) or empty it. Who sits where is kept once, not by month (server/src/routes/pods.js
// PUT /pods/seat, org.settings.seating).
//
// The plan is drawn in a 940 × 1590 space (an SVG of the furniture); the faces and name cards are
// laid over it at the same spots, in %, so they always sit on their chairs and desks.

type Pod = { id: string; name: string; kind: string; color: string; sortOrder: number };
type Person = { id: string; name: string; imageUrl: string | null };
type SeatsData = {
  canEdit?: boolean; meEditorId?: string | null; seating?: Record<string, string> | null;
  structure: { pods: Pod[]; members: Record<string, { podId: string }> };
  people: Person[];
};

const W = 940, H = 1590;
const TABLE = { x: 110, w: 720, h: 210 };
const TABLE_Y = [160, 600, 1040];
const COLS = [290, 650];
const DESK = { y: 1370, w: 160, h: 170, xs: [150, 630] };
type Seat = { id: string; label: string; table: string; cx: number; cy: number; turn: number; lx: number; ly: number };
// a, b: the top side, left and right; c, d: the side below. The name card sits on the laptop.
const SEATS: Seat[] = [
  ...TABLE_Y.flatMap((ty, t) => ["a", "b", "c", "d"].map((s, i) => {
    const top = i < 2, cx = COLS[i % 2];
    return {
      id: `t${t + 1}${s}`, label: `Table ${t + 1} · chair ${i + 1}`, table: `t${t + 1}`,
      cx, cy: top ? ty - 44 : ty + TABLE.h + 44, turn: top ? 0 : 180,
      lx: cx, ly: top ? ty + 46 : ty + TABLE.h - 46,
    };
  })),
  { id: "d1", label: "Desk 1", table: "d1", cx: 110, cy: DESK.y + 85, turn: -90, lx: 200, ly: DESK.y + 104 },
  { id: "d2", label: "Desk 2", table: "d2", cx: 830, cy: DESK.y + 85, turn: 90, lx: 740, ly: DESK.y + 104 },
];
const seatById = new Map(SEATS.map((s) => [s.id, s]));
const pct = (x: number, y: number): CSSProperties => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` });
const initialsOf = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const firstName = (n: string) => n.split(/\s+/)[0] ?? n;

// a chair, drawn with its back up and its seat toward the table, centred on 0,0
function Chair({ x, y, turn }: { x: number; y: number; turn: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <rect x={-56} y={-30} width={112} height={78} rx={26} fill="url(#os-chair)" />
      <rect x={-60} y={-50} width={120} height={38} rx={19} fill="url(#os-back)" />
      <path d="M-44 -22 Q0 -34 44 -22" fill="none" stroke="#fff" strokeWidth={3} strokeLinecap="round" opacity={0.85} />
    </g>
  );
}
function Laptop({ x, y, upright = false }: { x: number; y: number; upright?: boolean }) {
  const w = upright ? 56 : 92, h = upright ? 84 : 60;
  return (
    <g>
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={8} fill="#eef1f7" stroke="#c4cbda" strokeWidth={2} />
      <rect x={x - (upright ? 11 : 16)} y={y - (upright ? 15 : 10)} width={upright ? 22 : 32} height={upright ? 30 : 20} rx={3} fill="#b6c0d5" />
    </g>
  );
}
// round a table that has the picked pod's people: a soft wide halo, then a solid line, in its colour
function Glow({ x, y, w, h, rx, color }: { x: number; y: number; w: number; h: number; rx: number; color?: string }) {
  return (
    <g fill="none" stroke={color}>
      <rect x={x - 14} y={y - 14} width={w + 28} height={h + 28} rx={rx + 14} strokeWidth={16} opacity={0.3} />
      <rect x={x - 9} y={y - 9} width={w + 18} height={h + 18} rx={rx + 9} strokeWidth={7} />
    </g>
  );
}
function Plant({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-15 2h30l-4 16a4 4 0 0 1-4 3h-14a4 4 0 0 1-4-3Z" fill="#fff" stroke="#d9dde8" strokeWidth={1.5} />
      <ellipse cx={-8} cy={-6} rx={10} ry={6} transform="rotate(-35 -8 -6)" fill="#5cb85c" />
      <ellipse cx={8} cy={-7} rx={10} ry={6} transform="rotate(35 8 -7)" fill="#79cc57" />
    </g>
  );
}

// a patch of the floor, in plan units
type Box = { x: number; y: number; w: number; h: number };
const FULL: Box = { x: 0, y: 0, w: W, h: H };
// each table's patch of floor, its chairs and a margin round them
const AREA: Record<string, Box> = {
  ...Object.fromEntries(TABLE_Y.map((ty, t) => [`t${t + 1}`, { x: TABLE.x - 40, y: ty - 112, w: TABLE.w + 80, h: TABLE.h + 224 }])),
  d1: { x: 40, y: DESK.y - 50, w: 320, h: DESK.h + 100 },
  d2: { x: 580, y: DESK.y - 50, w: 320, h: DESK.h + 100 },
};
// the floor a pod's view shows: round the tables its people sit at, at least a long table's size,
// inside the plan (no one seated: the whole floor)
function boxFor(tables: string[]): Box {
  if (!tables.length) return FULL;
  let x0 = Math.min(...tables.map((t) => AREA[t].x)), y0 = Math.min(...tables.map((t) => AREA[t].y));
  let w = Math.max(...tables.map((t) => AREA[t].x + AREA[t].w)) - x0, h = Math.max(...tables.map((t) => AREA[t].y + AREA[t].h)) - y0;
  if (w < 800) { x0 -= (800 - w) / 2; w = 800; }
  if (h < 434) { y0 -= (434 - h) / 2; h = 434; }
  return { x: Math.max(0, Math.min(W - w, x0)), y: Math.max(0, Math.min(H - h, y0)), w, h };
}
// what's on screen before a change: which patch of floor, in which box (for the glide to the next)
type Shot = { rect: DOMRect; box: Box };
const EASE = "cubic-bezier(.22,.9,.24,1)";
const stillPlease = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Pick a pod and the floor glides and grows onto its tables (as the Map brings a pod forward): the
// pod list steps aside, its people light up, the rest fade, and the pod's details (details(), from
// pods.tsx: its goals, hours, brand jobs, people with their chairs, channels) come in beside it. The
// trail or Escape goes back to the whole floor, gliding out the same way.
export function OfficeSeats({ data, onSeat, details }: {
  data: SeatsData; onSeat: (seatId: string, editorId: string | null) => void;
  details?: (podId: string, onHot: (personId: string | null) => void) => ReactNode;
}) {
  const [focus, setFocus] = useState<string | null>(null); // a pod's id
  const [picking, setPicking] = useState<string | null>(null); // a seat's id
  const [hot, setHot] = useState<string | null>(null); // a person pointed at in the details
  const s = data.structure, seating = data.seating ?? {};
  const pods = useMemo(() => [...s.pods].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)), [s.pods]);
  const personOf = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data.people]);
  const podOfPerson = (id: string) => pods.find((p) => p.id === s.members[id]?.podId) ?? null;
  const seatOf = useMemo(() => new Map(Object.entries(seating).map(([seat, id]) => [id, seat])), [seating]);
  const focusPod = focus ? pods.find((p) => p.id === focus) ?? null : null;
  const inFocus = (seatId: string) => !!focusPod && s.members[seating[seatId]]?.podId === focusPod.id;
  const litTables = [...new Set(SEATS.filter((x) => inFocus(x.id)).map((x) => x.table))];
  const box = focusPod ? boxFor(litTables) : FULL;
  const unseated = data.people.filter((p) => !seatOf.has(p.id));
  const taken = SEATS.filter((x) => personOf.has(seating[x.id] ?? "")).length;

  // the glide: what was on screen, then (after the change is drawn) from there to here
  const planRef = useRef<HTMLDivElement>(null), zoomRef = useRef<HTMLDivElement>(null), floorRef = useRef<HTMLDivElement>(null);
  const shown = useRef<Box>(FULL);
  const from = useRef<Shot | null>(null);
  shown.current = box;
  const pick = useCallback((podId: string | null) => {
    const el = zoomRef.current ?? planRef.current;
    from.current = el ? { rect: el.getBoundingClientRect(), box: shown.current } : null;
    setHot(null);
    setFocus(podId);
  }, []);
  useLayoutEffect(() => {
    const was = from.current;
    from.current = null;
    const el = focusPod ? zoomRef.current : planRef.current;
    if (!was || !el || stillPlease()) return;
    const now = el.getBoundingClientRect(), to = shown.current;
    const kb = was.rect.width / was.box.w, ka = now.width / to.w;
    const tx = was.rect.left - now.left + kb * (to.x - was.box.x), ty = was.rect.top - now.top + kb * (to.y - was.box.y);
    el.animate([{ transform: `translate(${tx}px, ${ty}px) scale(${kb / ka})` }, { transform: "none" }], { duration: 650, easing: EASE });
    // the floor's top went up off the screen (a long page): bring it back into view
    const top = floorRef.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) floorRef.current?.scrollIntoView({ block: "start", behavior: stillPlease() ? "auto" : "smooth" });
  }, [focus, focusPod]);
  // a pod gone from this month (another month picked): back to the whole floor
  useEffect(() => { if (focus && !pods.some((p) => p.id === focus)) setFocus(null); }, [focus, pods]);
  useEffect(() => {
    if (!focus) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !picking) pick(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [focus, picking, pick]);

  if (data.seating === null) return <div className="pp-card kh-empty">Seating needs a database update first.</div>;
  const chair = (seatId: string) => {
    const pod = podOfPerson(seating[seatId] ?? "");
    if (data.canEdit) setPicking(seatId);
    else if (pod) pick(focus === pod.id ? null : pod.id);
  };
  const floor = (
    <Floor seating={seating} personOf={personOf} podOfPerson={podOfPerson} focusPod={focusPod} lit={litTables} inFocus={inFocus}
      canEdit={!!data.canEdit} me={data.meEditorId ?? null} hot={hot} full={!!focusPod} onChair={chair} />
  );
  return (
    <div className={"os" + (focusPod ? " focusing zoomed" : "")} style={focusPod ? ({ "--pd-c": focusPod.color } as CSSProperties) : undefined}>
      {!focusPod && (
        <aside className="pp-card os-side">
          <div className="os-sidehd">
            <b>Seating</b>
            <small>{taken} of {SEATS.length} chairs taken</small>
          </div>
          <p className="os-help">{data.canEdit ? "Pick a pod to see its table up close. Click a chair to seat someone." : "Pick a pod to see its table up close."}</p>
          <div className="os-pods" role="group" aria-label="Show a pod's table">
            {pods.map((p) => {
              const ppl = data.people.filter((x) => s.members[x.id]?.podId === p.id), seated = ppl.filter((x) => seatOf.has(x.id)).length;
              return (
                <button key={p.id} type="button" className="os-pod" style={{ "--pd-c": p.color } as CSSProperties} onClick={() => pick(p.id)}>
                  <i aria-hidden="true" /> <span>{p.name}</span>
                  <small>{ppl.length ? `${seated} of ${ppl.length} seated` : "no one"}</small>
                </button>
              );
            })}
          </div>
          {unseated.length > 0 && (
            <>
              <div className="os-sub">No chair yet · {unseated.length}</div>
              <ul className="os-list">
                {unseated.map((x) => (
                  <li key={x.id}><Face p={x} color={podOfPerson(x.id)?.color ?? null} small />{x.name}<small>{podOfPerson(x.id)?.name ?? "No pod"}</small></li>
                ))}
              </ul>
            </>
          )}
        </aside>
      )}

      <div className="pp-card os-floor" ref={floorRef}>
        {focusPod ? (
          <>
            <nav className="os-crumbs" aria-label="Where you are">
              <button type="button" onClick={() => pick(null)}>All tables</button>
              <span className="sep">›</span>
              <b>{focusPod.name}</b>
              <span className="pp-grow" />
              <span className="os-hop" role="group" aria-label="Another pod">
                {pods.map((p) => (
                  <button key={p.id} type="button" className={p.id === focusPod.id ? "on" : ""} aria-pressed={p.id === focusPod.id} title={p.name}
                    style={{ "--pd-c": p.color } as CSSProperties} onClick={() => p.id !== focusPod.id && pick(p.id)}>
                    <i aria-hidden="true" />{p.name}
                  </button>
                ))}
              </span>
              <button type="button" className="os-close" aria-label="Back to all tables" onClick={() => pick(null)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </nav>
            <div className="os-focus">
              <div className="os-zoom" ref={zoomRef} style={{ aspectRatio: `${box.w} / ${box.h}`, maxWidth: `${Math.round((680 * box.w) / box.h)}px` }}>
                <div className="os-stage" style={{ width: `${(W / box.w) * 100}%`, height: `${(H / box.h) * 100}%`, left: `${(-box.x / box.w) * 100}%`, top: `${(-box.y / box.h) * 100}%` }}>
                  {floor}
                </div>
                {!litTables.length && <p className="os-nobody">No one from {focusPod.name} has a chair yet.</p>}
              </div>
              <aside className="os-brief" key={focusPod.id} aria-label={`${focusPod.name} in brief`}>{details?.(focusPod.id, setHot)}</aside>
            </div>
          </>
        ) : (
          <div className="os-plan" ref={planRef}>{floor}</div>
        )}
      </div>

      {picking && data.canEdit && (
        <SeatPicker seat={seatById.get(picking)!} data={data} pods={pods} seatOf={seatOf}
          onPick={(id) => { onSeat(picking, id); setPicking(null); }} onClose={() => setPicking(null)} />
      )}
    </div>
  );
}

// The floor itself: the furniture, then each person on their chair with their name card on the
// laptop in front of them. full: a pod's close-up (full names, bigger cards).
function Floor({ seating, personOf, podOfPerson, focusPod, lit, inFocus, canEdit, me, hot, full, onChair }: {
  seating: Record<string, string>; personOf: Map<string, Person>; podOfPerson: (id: string) => Pod | null; focusPod: Pod | null;
  lit: string[]; inFocus: (seatId: string) => boolean; canEdit: boolean; me: string | null; hot: string | null; full: boolean;
  onChair: (seatId: string) => void;
}) {
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="os-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e2ad84" /><stop offset="1" stopColor="#cd9165" /></linearGradient>
          <linearGradient id="os-chair" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#11718a" /><stop offset="1" stopColor="#0b5a6f" /></linearGradient>
          <linearGradient id="os-back" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1683a0" /><stop offset="1" stopColor="#0d6680" /></linearGradient>
          <filter id="os-sh" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="9" floodColor="#2a1d55" floodOpacity="0.16" /></filter>
        </defs>
        {SEATS.map((x) => <Chair key={x.id} x={x.cx} y={x.cy} turn={x.turn} />)}
        {TABLE_Y.map((ty, t) => {
          const on = lit.includes(`t${t + 1}`);
          return (
            <g key={ty} className={"os-table" + (on ? " lit" : "")}>
              {on && <Glow x={TABLE.x} y={ty} w={TABLE.w} h={TABLE.h} rx={36} color={focusPod?.color} />}
              <rect x={TABLE.x} y={ty} width={TABLE.w} height={TABLE.h} rx={36} fill="url(#os-wood)" stroke="#bd7f52" strokeWidth={2} filter="url(#os-sh)" />
              {COLS.map((cx) => (
                <g key={cx}>
                  <line x1={cx - 96} x2={cx + 96} y1={ty + TABLE.h / 2} y2={ty + TABLE.h / 2} stroke="#0e5c70" strokeWidth={12} strokeLinecap="round" />
                  <Laptop x={cx} y={ty + 46} />
                  <Laptop x={cx} y={ty + TABLE.h - 46} />
                </g>
              ))}
            </g>
          );
        })}
        {DESK.xs.map((dx, d) => {
          const on = lit.includes(`d${d + 1}`);
          return (
            <g key={dx} className={"os-table" + (on ? " lit" : "")}>
              {on && <Glow x={dx} y={DESK.y} w={DESK.w} h={DESK.h} rx={24} color={focusPod?.color} />}
              <rect x={dx} y={DESK.y} width={DESK.w} height={DESK.h} rx={24} fill="url(#os-wood)" stroke="#bd7f52" strokeWidth={2} filter="url(#os-sh)" />
              <Laptop x={d === 0 ? 200 : 740} y={DESK.y + 104} upright />
              <Plant x={d === 0 ? 178 : 762} y={DESK.y + 30} />
            </g>
          );
        })}
      </svg>

      {SEATS.map((x) => {
        const id = seating[x.id], p = id ? personOf.get(id) : undefined;
        if (!p && !canEdit) return null;
        const pod = p ? podOfPerson(p.id) : null;
        const cls = (p ? "" : " empty") + (inFocus(x.id) ? " in" : "") + (p && hot === p.id ? " hot" : "");
        const say = p ? `${x.label}: ${p.name}${pod ? ` (${pod.name})` : ""}` : `${x.label}: empty`;
        const first = p ? (p.id === me ? "You" : firstName(p.name)) : "";
        const rest = p && full && p.id !== me ? p.name.slice(first.length).trim() : "";
        return (
          <div key={x.id} className="os-spot">
            <button type="button" className={"os-seat" + cls} style={{ ...pct(x.cx, x.cy), "--pd-c": pod?.color ?? "var(--pp-text3)" } as CSSProperties}
              aria-label={canEdit ? `${say}. Change who sits here` : say} title={say} onClick={() => onChair(x.id)}>
              {p ? <Face p={p} color={pod?.color ?? null} /> : <span className="os-plus" aria-hidden="true">+</span>}
            </button>
            {p && (
              <span className={"os-card" + cls} style={{ ...pct(x.lx, x.ly), "--pd-c": pod?.color ?? "var(--pp-text3)" } as CSSProperties} aria-hidden="true">
                <i /><span>{first}{rest && <span className="os-rest"> {rest}</span>}</span>
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

// where someone sits, in words ("Table 2 · chair 3"), or null
export function seatLabelOf(seating: Record<string, string> | null | undefined, personId: string): string | null {
  const seat = Object.entries(seating ?? {}).find(([, id]) => id === personId)?.[0];
  return seat ? seatById.get(seat)?.label ?? null : null;
}

function Face({ p, color, small = false }: { p: Person; color: string | null; small?: boolean }) {
  return (
    <span className={"os-face" + (small ? " sm" : "")} style={color ? ({ "--pd-c": color } as CSSProperties) : undefined} aria-hidden="true">
      {p.imageUrl ? <img src={p.imageUrl} alt="" /> : initialsOf(p.name)}
    </span>
  );
}

// Who sits in this chair: everyone on the team, pod by pod (then those in no pod this month),
// with where they sit now. Picking someone moves them here.
function SeatPicker({ seat, data, pods, seatOf, onPick, onClose }: {
  seat: Seat; data: SeatsData; pods: Pod[]; seatOf: Map<string, string>;
  onPick: (editorId: string | null) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const here = data.seating?.[seat.id] ?? null;
  const match = (p: Person) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase());
  const groups = [
    ...pods.map((pod) => ({ key: pod.id, name: pod.name, color: pod.color, people: data.people.filter((p) => data.structure.members[p.id]?.podId === pod.id) })),
    { key: "none", name: "No pod this month", color: null as string | null, people: data.people.filter((p) => !pods.some((pod) => pod.id === data.structure.members[p.id]?.podId)) },
  ].map((g) => ({ ...g, people: g.people.filter(match) })).filter((g) => g.people.length);
  return (
    <div className="modal-bg show" onClick={onClose}>
      <div className="modal os-pick" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Who sits at ${seat.label}`}>
        <div className="mhead">
          <h3>{seat.label}</h3>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="mbody">
          <input className="kh-in" autoFocus placeholder="Find someone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find someone" />
          <div className="os-picklist">
            {groups.length ? groups.map((g) => (
              <div key={g.key}>
                <div className="os-sub" style={g.color ? ({ "--pd-c": g.color } as CSSProperties) : undefined}>{g.color && <i aria-hidden="true" />}{g.name}</div>
                {g.people.map((p) => {
                  const now = seatOf.get(p.id);
                  return (
                    <button key={p.id} type="button" className={"os-pickrow" + (p.id === here ? " here" : "")} onClick={() => (p.id === here ? onClose() : onPick(p.id))}>
                      <Face p={p} color={g.color} small />
                      <span>{p.name}</span>
                      <small>{p.id === here ? "Sits here" : now ? `Now at ${seatById.get(now)?.label ?? "another chair"}` : "No chair yet"}</small>
                    </button>
                  );
                })}
              </div>
            )) : <p className="os-help">No one by that name.</p>}
          </div>
          <div className="os-pickfoot">
            {here && <button type="button" className="kh-btn" onClick={() => onPick(null)}>Empty this chair</button>}
            <span className="pp-grow" />
            <button type="button" className="kh-btn" onClick={onClose}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
