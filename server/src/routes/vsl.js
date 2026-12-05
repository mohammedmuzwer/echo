import { Router } from "express";
import { z } from "zod";
import { pool } from "../db.js";
import { hasColumn } from "../schema-flags.js";
import { isSuperHere } from "../super-admin.js";
import { positionKey } from "../attendance.js";

// VSL (20261206120000_vsl_day; the user's ask, 6 Dec 2026): each day's funnels — name, offer
// price, ad spend, paid and free leads — kept day by day, as the "VSL · Daily Performance"
// report has them (pages/vsl.tsx draws the report). For the Super Admin and anyone whose
// position (Team › Roster) is Manager.
//   GET /vsl?day=YYYY-MM-DD   { ready, day, funnels | null, savedAt, savedBy, before: { day, funnels } | null,
//                               days: [{ day, spend, paid, free }] } — that day (today, India time, by
//                               default); before: the latest day before it with numbers, to start a new day from
//   PUT /vsl/:day             { funnels: [{ name, price, spend, paid, free }] } — the day's funnels, in order;
//                               none: the day is cleared
export const vslRouter = Router();

const NEEDS_DB = "The VSL page needs a database update first (20261206120000_vsl_day).";
const NOT_YOURS = "The VSL page is for the Super Admin and the Managers.";
const ready = () => hasColumn("vsl_day", "funnels");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (s) => DAY.test(s ?? "") && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const todayIST = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

// the Super Admin, or a Manager by position
async function mayUse(req) {
  if (await isSuperHere(req)) return true;
  const { rows } = await pool.query(
    "select e.designation from app_user u join editor e on e.id = u.editor_id where u.id = $1 and e.org_id = $2",
    [req.user.sub, req.orgId],
  );
  return positionKey(rows[0]?.designation) === "manager";
}

const Funnel = z.object({
  name: z.string().trim().max(60),
  price: z.number().min(0).max(10_000_000).nullable(),
  spend: z.number().min(0).max(1_000_000_000),
  paid: z.number().int().min(0).max(10_000_000),
  free: z.number().int().min(0).max(10_000_000),
});
const Body = z.object({ funnels: z.array(Funnel).max(30) });
// a saved day's funnels, made safe to show (older or hand-made rows)
const clean = (list) => (Array.isArray(list) ? list : []).map((f) => ({
  name: String(f?.name ?? ""), price: f?.price == null ? null : Number(f.price) || 0,
  spend: Number(f?.spend) || 0, paid: Math.floor(Number(f?.paid) || 0), free: Math.floor(Number(f?.free) || 0),
}));
const totals = (list) => list.reduce((t, f) => ({ spend: t.spend + f.spend, paid: t.paid + f.paid, free: t.free + f.free }), { spend: 0, paid: 0, free: 0 });

vslRouter.get("/vsl", async (req, res, next) => {
  try {
    if (!(await mayUse(req))) return res.status(403).json({ error: NOT_YOURS });
    if (!(await ready())) return res.json({ ready: false, error: NEEDS_DB });
    const day = realDay(req.query.day) ? req.query.day : todayIST();
    const [{ rows: [row] }, { rows: [before] }, { rows: recent }] = await Promise.all([
      pool.query(
        `select v.funnels, v.updated_at, coalesce(nullif(u.name, ''), e.name) as who
           from vsl_day v left join app_user u on u.id = v.updated_by left join editor e on e.id = u.editor_id
          where v.org_id = $1 and v.day = $2`,
        [req.orgId, day],
      ),
      pool.query(
        "select day::text, funnels from vsl_day where org_id = $1 and day < $2 and jsonb_array_length(funnels) > 0 order by day desc limit 1",
        [req.orgId, day],
      ),
      pool.query("select day::text, funnels from vsl_day where org_id = $1 and jsonb_array_length(funnels) > 0 order by day desc limit 60", [req.orgId]),
    ]);
    res.json({
      ready: true, day,
      funnels: row ? clean(row.funnels) : null, savedAt: row?.updated_at ?? null, savedBy: row?.who ?? null,
      before: before ? { day: before.day, funnels: clean(before.funnels) } : null,
      days: recent.map((r) => ({ day: r.day, ...totals(clean(r.funnels)) })),
    });
  } catch (err) {
    next(err);
  }
});

vslRouter.put("/vsl/:day", async (req, res, next) => {
  try {
    if (!(await mayUse(req))) return res.status(403).json({ error: NOT_YOURS });
    if (!(await ready())) return res.status(409).json({ error: NEEDS_DB });
    const day = req.params.day;
    if (!realDay(day)) return res.status(400).json({ error: "That date couldn't be read." });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Each funnel needs a name of up to 60 letters, and numbers of 0 or more (leads in whole numbers)." });
    const funnels = parsed.data.funnels;
    if (!funnels.length) {
      await pool.query("delete from vsl_day where org_id = $1 and day = $2", [req.orgId, day]);
      return res.json({ day, funnels: [], savedAt: null, savedBy: null });
    }
    const { rows: [saved] } = await pool.query(
      `insert into vsl_day (org_id, day, funnels, updated_by, updated_at) values ($1, $2, $3::jsonb, $4, now())
       on conflict (org_id, day) do update set funnels = excluded.funnels, updated_by = excluded.updated_by, updated_at = now()
       returning updated_at`,
      [req.orgId, day, JSON.stringify(funnels), req.user.sub],
    );
    const { rows: [me] } = await pool.query(
      "select coalesce(nullif(u.name, ''), e.name) as who from app_user u left join editor e on e.id = u.editor_id where u.id = $1",
      [req.user.sub],
    );
    res.json({ day, funnels, savedAt: saved.updated_at, savedBy: me?.who ?? null });
  } catch (err) {
    next(err);
  }
});
