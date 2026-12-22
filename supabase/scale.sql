-- Ready for many matches at once (December 2026)
--
-- Run once: Supabase dashboard → SQL Editor → New query → paste all of this → Run.
-- Needs supabase/match-reliability.sql to have been run first. Best run once the
-- matching version of the game is live, but either order works: older copies of
-- the game carry on as they were, and newer ones do without until this is here.
-- It's all or nothing, and safe to run again. Running it deletes nothing. Part 4
-- sets up a clean-up that later deletes old matches; it says which, and how to
-- change or stop it.

begin;

-- 1. Moves are sent straight to the opponent ---------------------------------
--
-- Before, every player's browser watched the tables, and for every move the
-- server had to work out, listener by listener, who may see it. That runs out
-- at a few thousand players. Now the database sends each move itself, to a
-- private channel only the other seat can listen to: game:<room>:<seat>.

create or replace function public.send_moves()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  one record;
begin
  -- Moves saved together go as one message.
  for one in
    select n.room_id as room, n.action->>'player' as seat,
           jsonb_agg(jsonb_build_object('id', n.id, 'action', n.action, 'game_epoch', n.game_epoch) order by n.id) as list
    from new_rows n
    where n.action->>'player' in ('p1', 'p2')
    group by 1, 2
  loop
    perform realtime.send(
      -- Too big to send: just say there's something to fetch.
      case when length(one.list::text) > 100000 then '{}'::jsonb else jsonb_build_object('rows', one.list) end,
      'moves',
      'game:' || one.room || ':' || case one.seat when 'p1' then 'p2' else 'p1' end,
      true
    );
  end loop;
  return null;
exception when others then
  -- A move is never lost for want of telling someone: their game checks for itself too.
  raise warning 'send_moves: %', sqlerrm;
  return null;
end $$;
revoke all on function public.send_moves() from public, anon, authenticated;

drop trigger if exists send_moves on public.room_actions;
create trigger send_moves
  after insert on public.room_actions
  referencing new table as new_rows
  for each statement execute function public.send_moves();

-- Someone joined, or a game started or restarted: both players look again.
create or replace function public.send_room_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send('{}'::jsonb, 'room', 'game:' || new.id || ':p1', true);
  perform realtime.send('{}'::jsonb, 'room', 'game:' || new.id || ':p2', true);
  return null;
exception when others then
  raise warning 'send_room_changed: %', sqlerrm;
  return null;
end $$;
revoke all on function public.send_room_changed() from public, anon, authenticated;

drop trigger if exists send_room_changed on public.rooms;
create trigger send_room_changed
  after update on public.rooms
  for each row
  when ((old.status, old.game_epoch, old.p2_user_id) is distinct from (new.status, new.game_epoch, new.p2_user_id))
  execute function public.send_room_changed();

-- Who may listen: the player in that seat, and no one else. There's no rule
-- letting players send on it, so nobody can.
create or replace function public.is_my_game_channel(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_topic !~ '^game:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:p[12]$' then
    return false;
  end if;
  return exists (
    select 1 from public.rooms r
    where r.id = split_part(p_topic, ':', 2)::uuid
      and (select auth.uid()) = case split_part(p_topic, ':', 3) when 'p1' then r.p1_user_id else r.p2_user_id end
  );
end $$;
revoke all on function public.is_my_game_channel(text) from public, anon;
grant execute on function public.is_my_game_channel(text) to authenticated;

drop policy if exists "players hear their own game" on realtime.messages;
create policy "players hear their own game"
  on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and (select public.is_my_game_channel((select realtime.topic()))));

-- 2. "Have I missed anything?" in one small question ---------------------------

create or replace function public.match_check(p_room uuid, p_epoch integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'epoch', r.game_epoch,
    'count', (select count(*) from public.room_actions a where a.room_id = r.id and a.game_epoch = p_epoch),
    'sum', (select coalesce(sum(a.id), 0) from public.room_actions a where a.room_id = r.id and a.game_epoch = p_epoch)
  )
  from public.rooms r
  where r.id = p_room and (select auth.uid()) in (r.p1_user_id, r.p2_user_id)
$$;
revoke all on function public.match_check(uuid, integer) from public, anon;
grant execute on function public.match_check(uuid, integer) to authenticated;

-- 3. How each match ended ------------------------------------------------------
--
-- Kept for good, so clearing away old moves doesn't lose who won with what.
-- Each player's game reports it; `agreed` is true once both said the same,
-- false if they didn't, and empty with only one report.

create table if not exists public.match_results (
  id bigint generated always as identity primary key,
  room_id uuid not null,
  epoch integer not null,
  finished_at timestamptz not null default now(),
  p1_user_id uuid references auth.users(id) on delete set null,
  p2_user_id uuid references auth.users(id) on delete set null,
  p1_name text,
  p2_name text,
  p1_deck jsonb,
  p2_deck jsonb,
  winner text not null check (winner in ('p1', 'p2')),
  result jsonb not null check (length(result::text) <= 2000),
  reported_by text not null,
  agreed boolean,
  unique (room_id, epoch)
);
create index if not exists match_results_p1 on public.match_results (p1_user_id);
create index if not exists match_results_p2 on public.match_results (p2_user_id);
alter table public.match_results enable row level security;
revoke all on public.match_results from anon, authenticated;
grant select on public.match_results to authenticated;
drop policy if exists "players can read their own results" on public.match_results;
create policy "players can read their own results"
  on public.match_results for select to authenticated
  using ((select auth.uid()) in (p1_user_id, p2_user_id));

create or replace function public.record_result(p_room uuid, p_epoch integer, p_result jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  room public.rooms%rowtype;
  seat text;
begin
  select * into room from public.rooms where id = p_room;
  seat := case me when room.p1_user_id then 'p1' when room.p2_user_id then 'p2' end;
  if me is null or seat is null then
    raise exception 'Not your match.' using errcode = '42501';
  end if;
  if p_epoch is distinct from room.game_epoch or coalesce(p_result->>'winner', '') not in ('p1', 'p2') or length(p_result::text) > 2000 then
    raise exception 'That isn''t a result.' using errcode = '22023';
  end if;
  insert into public.match_results as m
    (room_id, epoch, p1_user_id, p2_user_id, p1_name, p2_name, p1_deck, p2_deck, winner, result, reported_by)
  values
    (room.id, p_epoch, room.p1_user_id, room.p2_user_id, room.p1_name, room.p2_name, room.p1_deck, room.p2_deck, p_result->>'winner', p_result, seat)
  on conflict (room_id, epoch) do update
    set agreed = (m.winner = excluded.winner)
    where m.reported_by <> excluded.reported_by and m.agreed is null;
end $$;
revoke all on function public.record_result(uuid, integer, jsonb) from public, anon;
grant execute on function public.record_result(uuid, integer, jsonb) to authenticated;

-- 4. Clearing away old matches ---------------------------------------------------
--
-- Every hour, a bit at a time, it deletes:
--   - rooms nobody joined, after 2 days;
--   - matches nobody has made a move in for 30 days, with their moves
--     (their results, above, stay);
--   - crash reports, after 90 days.
-- Matches from before 23 December 2026 are never touched.
--
-- To keep matches longer or shorter, change 30 days below and run this again.
-- To stop it altogether: select cron.unschedule('tidy-matches');

create or replace function public.tidy_matches(p_most integer default 1000)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  keep_matches constant interval := interval '30 days';
  keep_from constant timestamptz := timestamptz '2026-12-23 00:00+00';
  gone integer;
begin
  with old as (
    select r.id from public.rooms r
    where r.created_at >= keep_from
      and (
        (r.status = 'waiting' and r.created_at < now() - interval '2 days')
        or (
          r.created_at < now() - keep_matches
          and not exists (select 1 from public.room_actions a where a.room_id = r.id and a.created_at >= now() - keep_matches)
        )
      )
    order by r.created_at
    limit p_most
  )
  delete from public.rooms r using old where r.id = old.id;
  get diagnostics gone = row_count;
  delete from public.client_errors where created_at < now() - interval '90 days';
  return gone;
end $$;
revoke all on function public.tidy_matches(integer) from public, anon, authenticated;

create index if not exists rooms_oldest on public.rooms (created_at);

commit;

-- The timer. On its own, so that if your project can't have it the rest still stands.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('tidy-matches', '23 * * * *', 'select public.tidy_matches()');
exception when others then
  raise notice 'The hourly clean-up could not be set up (%). Everything else is in place. Turn on Cron under Integrations, then run this again.', sqlerrm;
end $$;

-- Tell the API about the new functions straight away.
notify pgrst, 'reload schema';
