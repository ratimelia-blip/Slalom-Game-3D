-- BUOY/LINE competition rooms (turn-based, like a real tournament).
-- Tables live in their own schema (not exposed to the API); the game only calls the
-- slalom_* functions below. Each player has a random id + secret kept on their phone.
create extension if not exists pgcrypto with schema extensions;
create schema if not exists slalom;

create table if not exists slalom.rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null check (char_length(name) between 1 and 40),
  host uuid not null,
  size int check (size is null or size between 2 and 1000),      -- null = unlimited, host starts it
  start_pass int not null default 0 check (start_pass between 0 and 30),
  status text not null default 'lobby' check (status in ('lobby', 'running', 'finished')),
  created_at timestamptz not null default now(),
  started_at timestamptz
);
create table if not exists slalom.players (
  room_id uuid not null references slalom.rooms(id) on delete cascade,
  player uuid not null,
  secret_hash text not null,
  name text not null check (char_length(name) between 1 and 20),
  joined_at timestamptz not null default now(),
  score numeric(6,2),
  detail text check (char_length(detail) <= 80),
  finished_at timestamptz,
  primary key (room_id, player)
);
alter table slalom.rooms enable row level security;
alter table slalom.players enable row level security;
revoke all on schema slalom from anon, authenticated;

create or replace function slalom._auth(p_room uuid, p_player uuid, p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from slalom.players where room_id = p_room and player = p_player
    and secret_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex'));
$$;

create or replace function public.slalom_room(p_code text) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('code', r.code, 'name', r.name, 'host', r.host, 'size', r.size, 'start_pass', r.start_pass,
    'status', r.status, 'players', coalesce((select json_agg(json_build_object('player', p.player, 'name', p.name, 'score', p.score,
      'detail', p.detail, 'done', p.finished_at is not null) order by p.score desc nulls last, p.joined_at)
      from slalom.players p where p.room_id = r.id), '[]'::json))
  from slalom.rooms r where r.code = upper(p_code);
$$;

create or replace function public.slalom_create_room(p_name text, p_size int, p_start int, p_player uuid, p_secret text, p_nick text) returns json
language plpgsql security definer set search_path = '' as $$
declare v_code text; v_id uuid;
begin
  if char_length(coalesce(p_secret, '')) < 16 then raise exception 'bad secret'; end if;
  loop
    v_code := upper(substr(translate(encode(extensions.gen_random_bytes(6), 'base64'), '+/=0O1IL', 'XYZ'), 1, 5));
    exit when char_length(v_code) = 5 and not exists (select 1 from slalom.rooms where code = v_code);
  end loop;
  insert into slalom.rooms (code, name, host, size, start_pass) values (v_code, left(trim(p_name), 40), p_player, p_size, coalesce(p_start, 0)) returning id into v_id;
  insert into slalom.players (room_id, player, secret_hash, name) values (v_id, p_player, encode(extensions.digest(p_secret, 'sha256'), 'hex'), left(trim(p_nick), 20));
  return public.slalom_room(v_code);
end $$;

create or replace function public.slalom_join_room(p_code text, p_player uuid, p_secret text, p_nick text) returns json
language plpgsql security definer set search_path = '' as $$
declare r slalom.rooms; n int;
begin
  select * into r from slalom.rooms where code = upper(p_code) for update;
  if not found then raise exception 'Room not found'; end if;
  if exists (select 1 from slalom.players where room_id = r.id and player = p_player) then
    if not slalom._auth(r.id, p_player, p_secret) then raise exception 'not allowed'; end if;
    return public.slalom_room(r.code);
  end if;
  if r.status <> 'lobby' then raise exception 'This competition has already started'; end if;
  select count(*) into n from slalom.players where room_id = r.id;
  if r.size is not null and n >= r.size then raise exception 'Room is full'; end if;
  insert into slalom.players (room_id, player, secret_hash, name) values (r.id, p_player, encode(extensions.digest(p_secret, 'sha256'), 'hex'), left(trim(p_nick), 20));
  if r.size is not null and n + 1 >= r.size then update slalom.rooms set status = 'running', started_at = now() where id = r.id; end if; -- full: starts by itself
  return public.slalom_room(r.code);
end $$;

create or replace function public.slalom_start_room(p_code text, p_player uuid, p_secret text) returns json
language plpgsql security definer set search_path = '' as $$
declare r slalom.rooms;
begin
  select * into r from slalom.rooms where code = upper(p_code) for update;
  if not found or r.host <> p_player or not slalom._auth(r.id, p_player, p_secret) then raise exception 'Only the host can start'; end if;
  if r.status = 'lobby' then
    if (select count(*) from slalom.players where room_id = r.id) < 2 then raise exception 'Wait for at least 2 skiers'; end if;
    update slalom.rooms set status = 'running', started_at = now() where id = r.id;
  elsif r.status = 'running' then
    update slalom.rooms set status = 'finished' where id = r.id; -- host ends the competition
  end if;
  return public.slalom_room(r.code);
end $$;

create or replace function public.slalom_submit(p_code text, p_player uuid, p_secret text, p_score numeric, p_detail text) returns json
language plpgsql security definer set search_path = '' as $$
declare r slalom.rooms;
begin
  select * into r from slalom.rooms where code = upper(p_code) for update;
  if not found or not slalom._auth(r.id, p_player, p_secret) then raise exception 'not allowed'; end if;
  if r.status <> 'running' then raise exception 'The competition is not running'; end if;
  if p_score < 0 or p_score > 200 or (p_score * 4) <> floor(p_score * 4) then raise exception 'bad score'; end if;
  update slalom.players set score = p_score, detail = left(p_detail, 80), finished_at = now()
    where room_id = r.id and player = p_player and finished_at is null;                -- one run each
  if not exists (select 1 from slalom.players where room_id = r.id and finished_at is null) then
    update slalom.rooms set status = 'finished' where id = r.id;
  end if;
  return public.slalom_room(r.code);
end $$;

revoke all on function slalom._auth(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.slalom_room(text), public.slalom_create_room(text, int, int, uuid, text, text),
  public.slalom_join_room(text, uuid, text, text), public.slalom_start_room(text, uuid, text),
  public.slalom_submit(text, uuid, text, numeric, text) to anon, authenticated;
