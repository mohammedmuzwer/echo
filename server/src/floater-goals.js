// Floater goals, pod by pod (the user's ask, 3 Dec 2026). Someone in a floater pod (Pods) takes
// what a full pod's channels still need, and Set goals says how much of each type is for which
// pod: "Reels: Pod A 10, Pod E 5". Their goal itself stays the total in editor_goal (15 Reels)
// and is scored by that total (the user's call); the split tells the floater whose work it is,
// and shows each pod's lead the floater's share (floater_goal, 20261203120000).
//
// A task counts for a pod when it's on one of that pod's channels or ad brands this month.
import { pool } from "./db.js";
import { hasColumn } from "./schema-flags.js";
import { jobCount } from "./job-count.js";

export const floaterGoalsReady = () => hasColumn("floater_goal", "jobs");

// the month's pods that hold channels (a floater pod too, when it holds its own: the user's
// call, 4 Dec 2026): id → { id, name, sortOrder, channelIds, adTeamIds, places: their names in order }
export async function podPlaces(orgId, month) {
  const { rows } = await pool.query(
    `select p.id, p.name, p.sort_order, pc.channel_id, pc.ad_team_id, coalesce(w.name, t.name) as place
       from pod p
       join pod_channel pc on pc.pod_id = p.id and pc.month = p.month
       left join workspace w on w.id = pc.channel_id left join ad_team t on t.id = pc.ad_team_id
      where p.org_id = $1 and p.month = $2
      order by p.sort_order, p.name, coalesce(w.name, t.name)`,
    [orgId, month],
  );
  const out = new Map();
  for (const r of rows) {
    const p = out.get(r.id) ?? { id: r.id, name: r.name, sortOrder: r.sort_order, channelIds: [], adTeamIds: [], places: [] };
    if (r.channel_id) p.channelIds.push(r.channel_id);
    if (r.ad_team_id) p.adTeamIds.push(r.ad_team_id);
    if (r.place && !p.places.includes(r.place)) p.places.push(r.place);
    out.set(r.id, p);
  }
  return out;
}

// the saved split for a month: [{ editorId, podId, contentFormatId, jobs }] (one person, or everyone),
// only for people still in a floater pod that month (someone moved out keeps no split)
export async function splitRows(orgId, month, editorId = null) {
  if (!(await floaterGoalsReady())) return [];
  const { rows } = await pool.query(
    `select f.editor_id as "editorId", f.pod_id as "podId", f.content_format_id as "contentFormatId", f.jobs
       from floater_goal f
      where f.org_id = $1 and f.period_month = $2${editorId ? " and f.editor_id = $3" : ""}
        and exists (select 1 from pod_member pm join pod p on p.id = pm.pod_id
                     where pm.org_id = f.org_id and pm.editor_id = f.editor_id and pm.month = f.period_month and p.kind = 'floater')`,
    editorId ? [orgId, month, editorId] : [orgId, month],
  );
  return rows;
}

// Is this person in a floater pod this month?
export async function isFloaterIn(orgId, month, editorId) {
  const { rowCount } = await pool.query(
    `select 1 from pod_member pm join pod p on p.id = pm.pod_id
      where pm.org_id = $1 and pm.month = $2 and pm.editor_id = $3 and p.kind = 'floater'`,
    [orgId, month, editorId],
  );
  return rowCount > 0;
}

// Replace a floater's split for the month (Set goals' save). split: [{ podId, contentFormatId, jobs }];
// returns an error to show, or null. Only for someone in a floater pod, and only this month's
// pods that hold channels (their own floater pod's too, when it holds some). c: the pool, or a client in the caller's transaction.
export async function writeSplit(c, { orgId, editorId, month, split, userId }) {
  if (!(await floaterGoalsReady())) return split.length ? "Splitting by pod needs a database update first." : null;
  const keep = split.filter((s) => s.jobs > 0);
  if (keep.length) {
    if (!(await isFloaterIn(orgId, month, editorId))) return "Only someone in a floater pod gets goals split by pod.";
    const pods = await podPlaces(orgId, month);
    if (keep.some((s) => !pods.has(s.podId))) return "One of those pods isn't this month's, or holds no channels.";
  }
  await c.query("delete from floater_goal where org_id = $1 and editor_id = $2 and period_month = $3", [orgId, editorId, month]);
  for (const s of keep) {
    await c.query(
      `insert into floater_goal (org_id, editor_id, pod_id, content_format_id, period_month, jobs, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [orgId, editorId, s.podId, s.contentFormatId, month, s.jobs, userId ?? null],
    );
  }
  return null;
}

// Each floater's split with what's done, per pod: editorId → contentFormatId → [{ podId, name,
// places, jobs, done, h1, h2 }]. done: their finished tasks of that type this month on that pod's
// channels and ad brands (bulk work its jobs, posting copies none, as goals count them); h1/h2:
// done in each review (1st–15th, 16th–end, India time).
export async function podShares(orgId, month, editorId = null) {
  const rows = await splitRows(orgId, month, editorId);
  if (!rows.length) return {};
  const pods = await podPlaces(orgId, month);
  const ids = [...new Set(rows.map((r) => r.editorId))];
  const { rows: done } = await pool.query(
    `select editor_id, content_format_id, channel_id, (to_jsonb(task)->>'ad_team_id')::uuid as ad_team_id,
            (completed_at >= ($2::date + 15)::timestamp at time zone 'Asia/Kolkata') as second,
            sum(case when coalesce(meta->>'postsFor', '') <> '' then 0 else ${jobCount("task")} end)::int as n
       from task
      where org_id = $1 and status = 'done' and editor_id = any($3::uuid[])
        and completed_at >= ($2::date)::timestamp at time zone 'Asia/Kolkata' and completed_at < ($2::date + interval '1 month')::timestamp at time zone 'Asia/Kolkata'
      group by 1, 2, 3, 4, 5`,
    [orgId, month, ids],
  );
  const podOfPlace = new Map();
  for (const p of pods.values()) {
    for (const id of p.channelIds) podOfPlace.set(`c:${id}`, p.id);
    for (const id of p.adTeamIds) podOfPlace.set(`a:${id}`, p.id);
  }
  const doneBy = new Map(); // editor:type:pod → { m, h1, h2 }
  for (const d of done) {
    const podId = (d.ad_team_id && podOfPlace.get(`a:${d.ad_team_id}`)) || (d.channel_id && podOfPlace.get(`c:${d.channel_id}`));
    if (!podId) continue;
    const k = `${d.editor_id}:${d.content_format_id}:${podId}`;
    const o = doneBy.get(k) ?? { m: 0, h1: 0, h2: 0 };
    o.m += d.n; o[d.second ? "h2" : "h1"] += d.n;
    doneBy.set(k, o);
  }
  const out = {};
  for (const r of rows) {
    const p = pods.get(r.podId);
    if (!p) continue;
    const d = doneBy.get(`${r.editorId}:${r.contentFormatId}:${r.podId}`) ?? { m: 0, h1: 0, h2: 0 };
    ((out[r.editorId] ??= {})[r.contentFormatId] ??= []).push({
      podId: p.id, name: p.name, sortOrder: p.sortOrder, places: p.places, channelIds: p.channelIds, adTeamIds: p.adTeamIds,
      jobs: r.jobs, done: d.m, h1: d.h1, h2: d.h2,
    });
  }
  for (const types of Object.values(out)) for (const list of Object.values(types)) list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return out;
}
