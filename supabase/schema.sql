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
