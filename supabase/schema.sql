-- Income gap site: purchases that unlock the paid calculator.
-- Run once in the Supabase SQL editor (or as a migration).
create table if not exists public.purchases (
  id bigint generated always as identity primary key,
  email text not null,
  name text,
  product text not null default 'income-gap-check',
  amount_cents integer,
  currency text,
  stripe_session_id text not null unique,
  stripe_customer_id text,
  livemode boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists purchases_email_idx on public.purchases (lower(email));

alter table public.purchases enable row level security;

-- Signed-in buyers can see only their own purchases. Inserts come from the
-- Stripe webhook using the service role key, which bypasses RLS.
drop policy if exists "buyers read own purchases" on public.purchases;
create policy "buyers read own purchases" on public.purchases
  for select to authenticated
  using (lower(email) = lower((select auth.jwt()) ->> 'email'));

-- Saved reports: a signed-in buyer's saved calculator inputs and results,
-- listed on carmen/profile.html. Safe to run again; it drops nothing.
create table if not exists public.saved_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  inputs jsonb not null check (pg_column_size(inputs) < 8192),
  results jsonb not null default '{}'::jsonb check (pg_column_size(results) < 8192),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists saved_reports_user_idx on public.saved_reports (user_id, updated_at desc);

alter table public.saved_reports enable row level security;

-- Each buyer reads and changes only their own rows.
drop policy if exists "own reports select" on public.saved_reports;
create policy "own reports select" on public.saved_reports
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own reports insert" on public.saved_reports;
create policy "own reports insert" on public.saved_reports
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own reports update" on public.saved_reports;
create policy "own reports update" on public.saved_reports
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own reports delete" on public.saved_reports;
create policy "own reports delete" on public.saved_reports
  for delete to authenticated using (user_id = (select auth.uid()));

-- Keep updated_at current on edits.
create or replace function public.saved_reports_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists saved_reports_touch on public.saved_reports;
create trigger saved_reports_touch before update on public.saved_reports
  for each row execute function public.saved_reports_touch();

-- The browser reaches the table through the Data API as "authenticated".
grant select, insert, update, delete on public.saved_reports to authenticated;

-- ===================================================================
-- Membership ($49/month, optional +$20 partner seat): member dashboard.
-- Safe to run again; it drops no tables and changes nothing above.
-- ===================================================================

-- Memberships: one row per Stripe subscription. Written only by the Stripe
-- webhook (service role). Email can arrive after the subscription event.
create table if not exists public.memberships (
  stripe_subscription_id text primary key,
  email text,
  name text,
  stripe_customer_id text,
  status text not null default 'incomplete',
  partner_seat boolean not null default false,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  livemode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists memberships_email_idx on public.memberships (lower(email));
alter table public.memberships enable row level security;
drop policy if exists "members read own membership" on public.memberships;
create policy "members read own membership" on public.memberships
  for select to authenticated
  using (lower(email) = lower((select auth.jwt()) ->> 'email'));
grant select on public.memberships to authenticated;

-- Households: the shared space for a member, plus a partner in couple mode.
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users (id) on delete cascade,
  owner_email text not null,
  mode text not null default 'personal' check (mode in ('personal', 'couple')),
  created_at timestamptz not null default now()
);
create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'partner')),
  display_name text check (char_length(display_name) <= 40),
  created_at timestamptz not null default now(),
  unique (household_id, email)
);
create unique index if not exists household_members_user_idx on public.household_members (user_id) where user_id is not null;
create unique index if not exists household_members_one_partner on public.household_members (household_id) where role = 'partner';
alter table public.households enable row level security;
alter table public.household_members enable row level security;

-- True when the signed-in person has an active membership of their own.
create or replace function public.has_own_membership() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m
    where lower(m.email) = lower(auth.jwt() ->> 'email')
      and m.status in ('active', 'trialing', 'past_due'));
$$;

-- True when the signed-in person belongs to this household AND it is paid for:
-- the owner's membership is active, and for a partner it includes the partner seat.
create or replace function public.can_use_household(hid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.household_members hm
    join public.households h on h.id = hm.household_id
    join public.memberships m on lower(m.email) = lower(h.owner_email)
    where hm.household_id = hid and hm.user_id = auth.uid()
      and m.status in ('active', 'trialing', 'past_due')
      and (hm.role = 'owner' or m.partner_seat));
$$;

-- What the dashboard needs to know on load. Claims a pending partner invite
-- for this email, and creates a household for a paying member who has none.
create or replace function public.member_home() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); em text := lower(auth.jwt() ->> 'email'); hid uuid; r text;
begin
  if uid is null then return jsonb_build_object('member', false); end if;
  update public.household_members set user_id = uid
    where user_id is null and lower(email) = em and role = 'partner'
      and not exists (select 1 from public.household_members x where x.user_id = uid);
  select household_id, role into hid, r from public.household_members where user_id = uid;
  if hid is null and public.has_own_membership() then
    insert into public.households (owner_id, owner_email) values (uid, em)
      on conflict (owner_id) do update set owner_email = excluded.owner_email returning id into hid;
    insert into public.household_members (household_id, user_id, email, role)
      values (hid, uid, em, 'owner') on conflict (household_id, email) do update set user_id = uid;
    r := 'owner';
  end if;
  if hid is null or not public.can_use_household(hid) then
    return jsonb_build_object('member', false, 'household_id', hid);
  end if;
  return jsonb_build_object('member', true, 'household_id', hid, 'role', r,
    'mode', (select mode from public.households where id = hid),
    'partner_seat', (select m.partner_seat from public.households h join public.memberships m
       on lower(m.email) = lower(h.owner_email) and m.status in ('active','trialing','past_due')
       where h.id = hid order by m.partner_seat desc limit 1));
end $$;
revoke all on function public.member_home() from public, anon;
grant execute on function public.member_home() to authenticated;
grant execute on function public.has_own_membership() to authenticated;
grant execute on function public.can_use_household(uuid) to authenticated;

drop policy if exists "household read" on public.households;
create policy "household read" on public.households for select to authenticated
  using (public.can_use_household(id));
drop policy if exists "household owner update" on public.households;
create policy "household owner update" on public.households for update to authenticated
  using (owner_id = (select auth.uid()) and public.can_use_household(id))
  with check (owner_id = (select auth.uid()));
grant select, update (mode) on public.households to authenticated;

drop policy if exists "members read household" on public.household_members;
create policy "members read household" on public.household_members for select to authenticated
  using (public.can_use_household(household_id));
drop policy if exists "members rename self" on public.household_members;
create policy "members rename self" on public.household_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "owner removes partner" on public.household_members;
create policy "owner removes partner" on public.household_members for delete to authenticated
  using (role = 'partner' and exists (select 1 from public.households h
    where h.id = household_id and h.owner_id = (select auth.uid())));
grant select, update (display_name), delete on public.household_members to authenticated;
-- Partner invites are added by /api/invite-partner with the service role key.

-- Goal: one per household (inputs for the gap math, as JSON).
create table if not exists public.goals (
  household_id uuid primary key references public.households (id) on delete cascade,
  data jsonb not null check (pg_column_size(data) < 8192),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
-- Weekly check-ins: one per person per week (week starts Monday).
create table if not exists public.checkins (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  week_start date not null,
  saved numeric(12,2) not null default 0 check (saved between 0 and 10000000),
  debt_paid numeric(12,2) not null default 0 check (debt_paid between 0 and 10000000),
  confidence smallint check (confidence between 1 and 5),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (household_id, user_id, week_start)
);
-- Monthly reviews: income and updated balances, one per household per month.
create table if not exists public.monthly_reviews (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 8192),
  updated_at timestamptz not null default now(),
  unique (household_id, month)
);
-- Expenses logged by month and category.
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  category text not null check (category in ('housing','food','health','transport','debt','insurance','fun','giving','other')),
  amount numeric(12,2) not null check (amount between 0 and 10000000),
  note text check (char_length(note) <= 120),
  created_at timestamptz not null default now()
);
create index if not exists expenses_hh_month_idx on public.expenses (household_id, month);
-- Debts and their payoff details.
create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  balance numeric(12,2) not null check (balance between 0 and 100000000),
  apr numeric(5,2) not null default 0 check (apr between 0 and 100),
  min_payment numeric(12,2) not null default 0 check (min_payment between 0 and 10000000),
  paid_off boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.goals enable row level security;
alter table public.checkins enable row level security;
alter table public.monthly_reviews enable row level security;
alter table public.expenses enable row level security;
alter table public.debts enable row level security;

-- Each table: only people in a paid household read and change its rows.
do $$ declare t text; begin
  foreach t in array array['goals','monthly_reviews','expenses','debts'] loop
    execute format('drop policy if exists "household rows" on public.%I', t);
    execute format('create policy "household rows" on public.%I for all to authenticated
      using (public.can_use_household(household_id)) with check (public.can_use_household(household_id))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
-- Check-ins: everyone in the household reads them (joint streak); each person writes only their own.
drop policy if exists "household checkins read" on public.checkins;
create policy "household checkins read" on public.checkins for select to authenticated
  using (public.can_use_household(household_id));
drop policy if exists "own checkins write" on public.checkins;
create policy "own checkins write" on public.checkins for insert to authenticated
  with check (user_id = (select auth.uid()) and public.can_use_household(household_id));
drop policy if exists "own checkins update" on public.checkins;
create policy "own checkins update" on public.checkins for update to authenticated
  using (user_id = (select auth.uid()) and public.can_use_household(household_id))
  with check (user_id = (select auth.uid()) and public.can_use_household(household_id));
drop policy if exists "own checkins delete" on public.checkins;
create policy "own checkins delete" on public.checkins for delete to authenticated
  using (user_id = (select auth.uid()) and public.can_use_household(household_id));
grant select, insert, update, delete on public.checkins to authenticated;

-- Keep updated_at current.
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists goals_touch on public.goals;
create trigger goals_touch before update on public.goals for each row execute function public.touch_updated_at();
drop trigger if exists monthly_reviews_touch on public.monthly_reviews;
create trigger monthly_reviews_touch before update on public.monthly_reviews for each row execute function public.touch_updated_at();
drop trigger if exists debts_touch on public.debts;
create trigger debts_touch before update on public.debts for each row execute function public.touch_updated_at();
