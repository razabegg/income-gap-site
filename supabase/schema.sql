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
