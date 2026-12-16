-- Run this once in Supabase: SQL Editor -> New query -> Run.

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  join_code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table if not exists public.places (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  kind text not null default 'ready',
  place_id uuid references public.places(id) on delete set null,
  spot text not null default '',
  qty integer not null default 0,
  unit text not null default '',
  min_qty integer not null default 0,
  date_type text not null default 'none',
  date date,
  barcode text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.items
  add column if not exists barcode text not null default '';

create or replace function public.is_household_member(household uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members
    where household_id = household
      and user_id = auth.uid()
  );
$$;

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.places enable row level security;
alter table public.items enable row level security;

drop policy if exists "members can read households" on public.households;
create policy "members can read households" on public.households
  for select using (public.is_household_member(id));

drop policy if exists "users can read memberships" on public.household_members;
create policy "users can read memberships" on public.household_members
  for select using (user_id = auth.uid());

drop policy if exists "members can read places" on public.places;
create policy "members can read places" on public.places
  for select using (public.is_household_member(household_id));

drop policy if exists "members can change places" on public.places;
create policy "members can change places" on public.places
  for all using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "members can read items" on public.items;
create policy "members can read items" on public.items
  for select using (public.is_household_member(household_id));

drop policy if exists "members can change items" on public.items;
create policy "members can change items" on public.items
  for all using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

create or replace function public.create_household(household_name text, household_join_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_household_id uuid;
begin
  insert into public.households(name, join_code)
  values (btrim(household_name), upper(household_join_code))
  returning id into new_household_id;

  insert into public.household_members(household_id, user_id)
  values (new_household_id, auth.uid());

  return new_household_id;
end;
$$;

create or replace function public.join_household(household_join_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  found_household_id uuid;
begin
  select id into found_household_id
  from public.households
  where join_code = upper(household_join_code)
  limit 1;

  if found_household_id is null then
    raise exception 'Invite code not found';
  end if;

  insert into public.household_members(household_id, user_id)
  values (found_household_id, auth.uid())
  on conflict do nothing;

  return found_household_id;
end;
$$;

-- Allow the signed-in app to use its RLS-protected tables and functions.
grant usage on schema public to authenticated;
grant select on public.households to authenticated;
grant select on public.household_members to authenticated;
grant select, insert, update, delete on public.places to authenticated;
grant select, insert, update, delete on public.items to authenticated;

revoke execute on function public.is_household_member(uuid) from public, anon;
revoke execute on function public.create_household(text, text) from public, anon;
revoke execute on function public.join_household(text) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'items'
  ) then
    alter publication supabase_realtime add table public.items;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'places'
  ) then
    alter publication supabase_realtime add table public.places;
  end if;
end;
$$;
