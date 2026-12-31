begin;
select plan(5);

-- Fixed test identities are local to this rollback-only test transaction.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'rls-owner@example.invalid', '', now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('00000000-0000-0000-0000-000000000000', '20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'rls-other@example.invalid', '', now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
insert into public.encrypted_records (id, user_id, collection, version, iv, ciphertext, updated_at)
values ('30000000-0000-4000-8000-000000000003', auth.uid(), 'transactions', 1, 'AAAAAAAAAAAAAAAA', repeat('A', 64), now());
insert into public.wrapped_data_keys (user_id, version, salt, iterations, iv, ciphertext)
values (auth.uid(), 1, 'AAAAAAAAAAAAAAAAAAAAAA==', 600000, 'AAAAAAAAAAAAAAAA', repeat('A', 64));

select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}', true);
select is((select count(*)::integer from public.encrypted_records where id = '30000000-0000-4000-8000-000000000003'), 0, 'a second user cannot read another user record');
select is((select count(*)::integer from public.wrapped_data_keys where user_id = '10000000-0000-4000-8000-000000000001'), 0, 'a second user cannot read another user key');
select throws_ok($$insert into public.encrypted_records (id, user_id, collection, version, iv, ciphertext, updated_at) values ('40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 'transactions', 1, 'AAAAAAAAAAAAAAAA', repeat('A', 64), now())$$, '42501', null, 'a second user cannot write a row for another user');
select is((select count(*)::integer from public.encrypted_records where user_id = auth.uid()), 0, 'the second user only sees their own empty record set');
select is((select count(*)::integer from public.wrapped_data_keys where user_id = auth.uid()), 0, 'the second user only sees their own empty key set');

select * from finish();
rollback;
