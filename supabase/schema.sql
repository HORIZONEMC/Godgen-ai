-- GODGEN AI Stage 02 database schema (Supabase / PostgreSQL)
-- Run in Supabase SQL Editor. Review before applying to a live project.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user','staff','owner')),
  is_blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  prompt text not null,
  style text,
  aspect_ratio text,
  created_at timestamptz not null default now()
);
create index if not exists generations_user_day_idx on public.generations(user_id, created_at);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_user_created_idx on public.chat_messages(user_id, created_at);

create table if not exists public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  invited_by uuid not null references auth.users(id),
  accepted_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('owner','staff') and is_blocked = false
  );
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.profiles(id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name',''));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.generations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.staff_invites enable row level security;

drop policy if exists "profile read self or admin" on public.profiles;
create policy "profile read self or admin" on public.profiles for select
using (id = auth.uid() or public.is_admin());

drop policy if exists "user updates own display name" on public.profiles;
create policy "user updates own display name" on public.profiles for update
using (id = auth.uid()) with check (id = auth.uid() and role = 'user' and is_blocked = false);

drop policy if exists "admin updates profiles" on public.profiles;
create policy "admin updates profiles" on public.profiles for update
using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own generations or admin" on public.generations;
create policy "read own generations or admin" on public.generations for select
using (user_id = auth.uid() or public.is_admin());

drop policy if exists "insert own generations" on public.generations;
create policy "insert own generations" on public.generations for insert
with check (user_id = auth.uid() and not exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.is_blocked
));

drop policy if exists "read own chat" on public.chat_messages;
create policy "read own chat" on public.chat_messages for select
using (user_id = auth.uid() or public.is_admin());

drop policy if exists "insert own chat" on public.chat_messages;
create policy "insert own chat" on public.chat_messages for insert
with check (user_id = auth.uid());

drop policy if exists "admin manage staff invites" on public.staff_invites;
create policy "admin manage staff invites" on public.staff_invites for all
using (public.is_admin()) with check (public.is_admin());

-- Atomic quota reservation: invoke this from a trusted Edge Function only.
-- This inserts the generation record only if fewer than 10 exist since India midnight.
create or replace function public.reserve_generation(
  p_prompt text, p_style text default null, p_aspect_ratio text default null
) returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_count integer;
  v_id uuid;
  v_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if exists (select 1 from public.profiles where id=v_user and is_blocked) then
    raise exception 'Account is blocked';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 0));
  select count(*) into v_count from public.generations
    where user_id=v_user and created_at >= v_start;
  if v_count >= 10 then raise exception 'Daily image limit reached (10 per day)'; end if;
  insert into public.generations(user_id,prompt,style,aspect_ratio)
    values(v_user,p_prompt,p_style,p_aspect_ratio) returning id into v_id;
  return v_id;
end;
$$;

-- Prevent direct client invocation; call through an authenticated server-side Edge Function.
revoke all on function public.reserve_generation(text,text,text) from public, anon;
grant execute on function public.reserve_generation(text,text,text) to authenticated;

-- IMPORTANT:
-- 1) After the owner registers, set their role manually using their verified auth UUID:
--    update public.profiles set role='owner' where id='YOUR_AUTH_USER_UUID';
-- 2) Promote only selected, trusted accounts to staff using their verified UUID.
-- 3) Configure a private Storage bucket named 'user-attachments' and add owner-scoped policies.
-- 4) Keep service-role keys and all AI provider keys in Edge Function secrets only.
