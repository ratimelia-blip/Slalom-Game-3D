-- BUOY/LINE rooms v2: one run per skier. Starting your run is recorded on the server,
-- so quitting and rejoining cannot give a second try (a quit run scores what was skied).
alter table slalom.players add column if not exists started_at timestamptz;

create or replace function public.slalom_begin(p_code text, p_player uuid, p_secret text) returns json
language plpgsql security definer set search_path = '' as $$
declare r slalom.rooms;
begin
  select * into r from slalom.rooms where code = upper(p_code) for update;
  if not found or not slalom._auth(r.id, p_player, p_secret) then raise exception 'not allowed'; end if;
  if r.status <> 'running' then raise exception 'The competition is not running'; end if;
  update slalom.players set started_at = now() where room_id = r.id and player = p_player and started_at is null;
  if not found then raise exception 'You have already skied your run'; end if;
  return public.slalom_room(r.code);
end $$;

create or replace function public.slalom_room(p_code text) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('code', r.code, 'name', r.name, 'host', r.host, 'size', r.size, 'start_pass', r.start_pass,
    'status', r.status, 'players', coalesce((select json_agg(json_build_object('player', p.player, 'name', p.name, 'score', p.score,
      'detail', p.detail, 'done', p.finished_at is not null, 'started', p.started_at is not null) order by p.score desc nulls last, p.joined_at)
      from slalom.players p where p.room_id = r.id), '[]'::json))
  from slalom.rooms r where r.code = upper(p_code);
$$;

grant execute on function public.slalom_begin(text, uuid, text) to anon, authenticated;
