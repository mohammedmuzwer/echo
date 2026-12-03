-- Floater goals, pod by pod (Goals › Set goals; the user's ask, 3 Dec 2026). Someone in a
-- floater pod takes what a full pod's channels still need; this says how much of each type is
-- for which pod ("Reels: Pod A 10, Pod E 5"), so the floater knows whose work it is. Their goal
-- itself stays the total in editor_goal (15 Reels), and is scored by that total. A pod is one
-- month's (pods.js), so its share goes with it.
create table if not exists public.floater_goal (
  org_id            uuid not null references public.org(id) on delete cascade,
  editor_id         uuid not null references public.editor(id) on delete cascade,
  pod_id            uuid not null references public.pod(id) on delete cascade,
  content_format_id uuid not null references public.task_content_format(id) on delete cascade,
  period_month      date not null,
  jobs              int not null check (jobs > 0),
  updated_by        uuid references public.app_user(id) on delete set null,
  updated_at        timestamptz not null default now(),
  primary key (org_id, editor_id, pod_id, content_format_id, period_month)
);
create index if not exists floater_goal_pod_idx on public.floater_goal (pod_id);
create index if not exists floater_goal_month_idx on public.floater_goal (org_id, period_month);
alter table public.floater_goal enable row level security;
