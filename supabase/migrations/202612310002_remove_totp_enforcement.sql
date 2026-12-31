-- Run this once in the existing project's SQL Editor to remove the optional
-- TOTP-only policies that may have been installed by the previous migration.
drop policy if exists "verified MFA users require AAL2 for records" on public.encrypted_records;
drop policy if exists "verified MFA users require AAL2 for wrapped keys" on public.wrapped_data_keys;
