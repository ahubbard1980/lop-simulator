-- Match reliability (December 2026)
--
-- Run once: Supabase dashboard → SQL Editor → New query → paste all of this → Run.
-- Run it AFTER the matching version of the game is live: older copies of the
-- game join a room by reading it, which this stops, so joining from one of
-- those says "No room with that code" until the page is refreshed.
-- It's all or nothing, deletes no data, and is safe to run again.

begin;

-- 1. Rooms belong to the two players in them ---------------------------------
--
-- Before: any signed-in user could read every room (decks, hands, the order of
-- the cards) and change any room still waiting for a second player.
-- Now: only a room's own players can read it, and they can change only what
-- starting a game needs. A guest is seated by join_room() below.

alter table public.rooms enable row level security;

-- Every old rule on the table goes, whatever it was called: one left behind
-- would still let everyone in.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'rooms' loop
    execute format('drop policy %I on public.rooms', p.policyname);
  end loop;
end $$;

create policy "players can read their own room"
  on public.rooms for select to authenticated
  using ((select auth.uid()) in (host_user_id, p1_user_id, p2_user_id));

create policy "players can open a room as its host"
  on public.rooms for insert to authenticated
  with check ((select auth.uid()) = host_user_id and (select auth.uid()) = p1_user_id and p2_user_id is null and status = 'waiting');

create policy "players can start games in their own room"
  on public.rooms for update to authenticated
  using ((select auth.uid()) in (p1_user_id, p2_user_id))
  with check ((select auth.uid()) in (p1_user_id, p2_user_id));

-- Not the seats, the names or the decks they joined with.
revoke update on public.rooms from anon, authenticated;
grant update (initial_state, status, game_epoch) on public.rooms to authenticated;

create or replace function public.join_room(p_code text, p_name text, p_deck jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  room public.rooms%rowtype;
begin
  if me is null then
    raise exception 'Sign in to join a room.' using errcode = '42501';
  end if;
  if p_deck is null or jsonb_typeof(p_deck) <> 'object' or length(p_deck::text) > 200000 or length(coalesce(p_name, '')) > 200 then
    raise exception 'That deck can''t be used.' using errcode = '22023';
  end if;

  select * into room from public.rooms where code = upper(trim(p_code));
  if not found then
    return jsonb_build_object('notFound', true);
  end if;
  -- Already in it: back to their seat.
  if room.p2_user_id = me then
    return jsonb_build_object('roomId', room.id);
  end if;

  -- Only while the seat is empty, so of two people joining at once, one gets it.
  update public.rooms
    set p2_user_id = me, p2_name = p_name, p2_deck = p_deck
    where id = room.id and p2_user_id is null and status = 'waiting';
  if not found then
    return jsonb_build_object('full', true);
  end if;
  return jsonb_build_object('roomId', room.id);
end $$;

revoke all on function public.join_room(text, text, jsonb) from public, anon;
grant execute on function public.join_room(text, text, jsonb) to authenticated;

-- 2. Moves -------------------------------------------------------------------
--
-- Finding a game's moves without looking through everyone's.
create index if not exists room_actions_by_game on public.room_actions (room_id, game_epoch, id);

-- No move is anywhere near this big. (Rows already there aren't checked.)
alter table public.room_actions drop constraint if exists room_actions_action_size;
alter table public.room_actions add constraint room_actions_action_size check (length(action::text) <= 200000) not valid;

-- 3. Board colors, kept with the account --------------------------------------

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  top_color text not null,
  bottom_color text not null,
  updated_at timestamptz not null default now()
);
alter table public.user_settings enable row level security;
drop policy if exists "Users manage their own settings" on public.user_settings;
create policy "Users manage their own settings"
  on public.user_settings for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.user_settings to authenticated;

-- 4. A record of what goes wrong in players' browsers --------------------------
--
-- Players can add to it but not read it. Look at it in the Table Editor.

create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  place text not null check (length(place) <= 200),
  message text not null check (length(message) <= 500),
  stack text check (length(stack) <= 4000),
  build text check (length(build) <= 200),
  protocol integer,
  room_id uuid,
  browser text check (length(browser) <= 300)
);
create index if not exists client_errors_newest on public.client_errors (created_at desc);
alter table public.client_errors enable row level security;
drop policy if exists "players can report errors" on public.client_errors;
create policy "players can report errors"
  on public.client_errors for insert to authenticated
  with check (user_id = (select auth.uid()));
revoke all on public.client_errors from anon, authenticated;
grant insert (place, message, stack, build, protocol, room_id, browser) on public.client_errors to authenticated;

commit;

-- Tell the API about the new table and function straight away.
notify pgrst, 'reload schema';
