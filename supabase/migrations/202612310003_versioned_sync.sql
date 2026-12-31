-- Turn the existing identity sequence into a sequence that advances on every
-- accepted update as well as insert. `version` is the optimistic concurrency
-- revision; callers must provide the revision they last observed.
alter table public.encrypted_records
  alter column server_sequence drop identity if exists;
create sequence if not exists public.encrypted_records_server_sequence_seq;
select setval(
  'public.encrypted_records_server_sequence_seq'::regclass,
  coalesce((select max(server_sequence) from public.encrypted_records), 1),
  exists(select 1 from public.encrypted_records)
);
alter table public.encrypted_records
  alter column server_sequence set default nextval('public.encrypted_records_server_sequence_seq'::regclass);
alter sequence public.encrypted_records_server_sequence_seq
  owned by public.encrypted_records.server_sequence;
grant usage, select on sequence public.encrypted_records_server_sequence_seq to authenticated;
alter table public.encrypted_records
  alter column version set default 1;
alter table public.encrypted_records
  drop constraint if exists encrypted_records_version_check;
alter table public.encrypted_records
  add constraint encrypted_records_version_check check (version > 0);

create or replace function public.sync_encrypted_records(p_changes jsonb)
returns table (
  accepted boolean,
  id uuid,
  collection text,
  version integer,
  server_sequence bigint,
  iv text,
  ciphertext text,
  updated_at timestamptz,
  deleted_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  current_row public.encrypted_records%rowtype;
  requested_id uuid;
  requested_collection text;
  base_version integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) > 100 then
    raise exception 'A sync batch must contain at most 100 records.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(p_changes)
  loop
    requested_id := (item->>'id')::uuid;
    requested_collection := item->>'collection';
    base_version := (item->>'base_version')::integer;
    if base_version < 0 then
      raise exception 'Invalid base version.' using errcode = '22023';
    end if;

    select er.* into current_row
      from public.encrypted_records er
      where er.user_id = (select auth.uid()) and er.id = requested_id
      for update;

    if not found and base_version = 0 then
      insert into public.encrypted_records (
        id, user_id, collection, version, iv, ciphertext, updated_at, deleted_at
      ) values (
        requested_id, (select auth.uid()), requested_collection, 1,
        item->>'iv', item->>'ciphertext', (item->>'updated_at')::timestamptz,
        nullif(item->>'deleted_at', '')::timestamptz
      ) returning * into current_row;
      return query select true, current_row.id, current_row.collection, current_row.version,
        current_row.server_sequence, current_row.iv, current_row.ciphertext,
        current_row.updated_at, current_row.deleted_at;
    elsif found and base_version = current_row.version then
      update public.encrypted_records er set
        collection = requested_collection,
        version = er.version + 1,
        server_sequence = nextval('public.encrypted_records_server_sequence_seq'::regclass),
        iv = item->>'iv',
        ciphertext = item->>'ciphertext',
        updated_at = (item->>'updated_at')::timestamptz,
        deleted_at = nullif(item->>'deleted_at', '')::timestamptz
      where er.user_id = (select auth.uid()) and er.id = requested_id
      returning er.* into current_row;
      return query select true, current_row.id, current_row.collection, current_row.version,
        current_row.server_sequence, current_row.iv, current_row.ciphertext,
        current_row.updated_at, current_row.deleted_at;
    elsif found then
      return query select false, current_row.id, current_row.collection, current_row.version,
        current_row.server_sequence, current_row.iv, current_row.ciphertext,
        current_row.updated_at, current_row.deleted_at;
    else
      return query select false, requested_id, requested_collection, 0, 0::bigint,
        null::text, null::text, null::timestamptz, null::timestamptz;
    end if;
  end loop;
end;
$$;

revoke all on function public.sync_encrypted_records(jsonb) from public, anon;
grant execute on function public.sync_encrypted_records(jsonb) to authenticated;
