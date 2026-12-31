create table if not exists public.encrypted_records (
  id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  collection text not null check (collection in ('accounts', 'transactions', 'budgets', 'recurringBills', 'savingsGoals', 'planning')),
  version integer not null check (version = 1),
  server_sequence bigint generated always as identity,
  iv text not null check (length(iv) <= 64),
  ciphertext text not null check (length(ciphertext) <= 1000000),
  updated_at timestamptz not null,
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index if not exists encrypted_records_user_sequence_idx
  on public.encrypted_records (user_id, server_sequence);

create table if not exists public.wrapped_data_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  version integer not null check (version = 1),
  salt text not null check (length(salt) <= 64),
  iterations integer not null check (iterations >= 600000 and iterations <= 10000000),
  iv text not null check (length(iv) <= 64),
  ciphertext text not null check (length(ciphertext) = 64),
  updated_at timestamptz not null default now()
);

alter table public.encrypted_records enable row level security;
alter table public.encrypted_records force row level security;
alter table public.wrapped_data_keys enable row level security;
alter table public.wrapped_data_keys force row level security;

revoke all on public.encrypted_records from anon, authenticated;
revoke all on public.wrapped_data_keys from anon, authenticated;
grant select, insert, update, delete on public.encrypted_records to authenticated;
grant select, insert, update, delete on public.wrapped_data_keys to authenticated;
grant usage, select on sequence public.encrypted_records_server_sequence_seq to authenticated;

create policy "users manage only their encrypted records"
  on public.encrypted_records for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "users manage only their wrapped data key"
  on public.wrapped_data_keys for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- MFA is optional. If a user has verified a factor, every data/key operation
-- requires an AAL2 session. Users without a verified factor may use AAL1.
create policy "verified MFA users require AAL2 for records"
  on public.encrypted_records as restrictive for all to authenticated
  using (
    array[(select auth.jwt()->>'aal')] <@ (
      select case when count(id) > 0 then array['aal2'] else array['aal1', 'aal2'] end
      from auth.mfa_factors
      where user_id = (select auth.uid()) and status = 'verified'
    )
  )
  with check (
    array[(select auth.jwt()->>'aal')] <@ (
      select case when count(id) > 0 then array['aal2'] else array['aal1', 'aal2'] end
      from auth.mfa_factors
      where user_id = (select auth.uid()) and status = 'verified'
    )
  );

create policy "verified MFA users require AAL2 for wrapped keys"
  on public.wrapped_data_keys as restrictive for all to authenticated
  using (
    array[(select auth.jwt()->>'aal')] <@ (
      select case when count(id) > 0 then array['aal2'] else array['aal1', 'aal2'] end
      from auth.mfa_factors
      where user_id = (select auth.uid()) and status = 'verified'
    )
  )
  with check (
    array[(select auth.jwt()->>'aal')] <@ (
      select case when count(id) > 0 then array['aal2'] else array['aal1', 'aal2'] end
      from auth.mfa_factors
      where user_id = (select auth.uid()) and status = 'verified'
    )
  );
