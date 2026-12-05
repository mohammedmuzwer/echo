-- VSL daily numbers (the user's ask, 6 Dec 2026), as the "VSL · Daily Performance" report has
-- them: each day's funnels — name, offer price (₹199, ₹50…), ad spend, paid and free leads —
-- in the order they were entered: [{ name, price, spend, paid, free }]. One row a day. The
-- Super Admin and the Managers enter it on the VSL page (server/src/routes/vsl.js).
create table if not exists public.vsl_day (
  org_id     uuid not null references public.org(id) on delete cascade,
  day        date not null,
  funnels    jsonb not null default '[]'::jsonb,
  updated_by uuid references public.app_user(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, day)
);
alter table public.vsl_day enable row level security;
