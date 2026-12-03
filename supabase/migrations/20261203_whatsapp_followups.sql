-- WhatsApp follow-ups: a record of which businesses an administrator messaged, so the
-- team does not message the same business twice. Repeatable.
--
-- The message itself is sent by the administrator in WhatsApp; nothing here sends anything.
-- Only administrators (with the second sign-in step, when they turned it on) can read or
-- write this table. Visitors and ordinary signed-in accounts get nothing.
begin;
create table if not exists public.whatsapp_followups (
  id uuid primary key default gen_random_uuid(),
  business_name text not null check (length(trim(business_name)) between 1 and 160),
  phone text not null check (phone ~ '^[1-9][0-9]{7,14}$'),
  language text not null default 'en' check (language in ('en','ms','zh')),
  sent_by uuid default auth.uid(),
  sent_at timestamptz not null default now()
);
create index if not exists whatsapp_followups_phone_idx on public.whatsapp_followups(phone);
create index if not exists whatsapp_followups_sent_idx on public.whatsapp_followups(sent_at desc);

alter table public.whatsapp_followups enable row level security;
drop policy if exists "Admins read follow-ups" on public.whatsapp_followups;
create policy "Admins read follow-ups" on public.whatsapp_followups
for select to authenticated using ((select public.is_admin()));
-- An administrator records only their own sends.
drop policy if exists "Admins record follow-ups" on public.whatsapp_followups;
create policy "Admins record follow-ups" on public.whatsapp_followups
for insert to authenticated with check ((select public.is_admin()) and sent_by = (select auth.uid()));
drop policy if exists "Admins remove follow-ups" on public.whatsapp_followups;
create policy "Admins remove follow-ups" on public.whatsapp_followups
for delete to authenticated using ((select public.is_admin()));
revoke all on public.whatsapp_followups from anon, authenticated;
grant select, insert, delete on public.whatsapp_followups to authenticated;
grant all on public.whatsapp_followups to service_role;
commit;
