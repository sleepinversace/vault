-- Vault: run this once in your Supabase project (SQL Editor → New query → Run).
-- It creates two tables. Row Level Security makes every row visible and
-- editable only by the account that owns it, so the public "anon" key in the
-- app can't read anyone's notes without that person's sign-in.

create table if not exists public.notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  path    text not null,
  content text not null default '',
  mtime   bigint not null default 0,
  primary key (user_id, path)
);

create table if not exists public.folders (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name    text not null,
  primary key (user_id, name)
);

alter table public.notes   enable row level security;
alter table public.folders enable row level security;

drop policy if exists "own notes" on public.notes;
create policy "own notes" on public.notes
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own folders" on public.folders;
create policy "own folders" on public.folders
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Nobody signed out gets anything.
revoke all on public.notes, public.folders from anon;
grant select, insert, update, delete on public.notes, public.folders to authenticated;

-- ---- Money: bank transactions and your money settings (rules, budgets) ----
create table if not exists public.money_tx (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id          text not null,                 -- date|amount|balance, so re-importing a statement never doubles up
  date        date not null,
  description text not null,
  amount      numeric(12,2) not null,        -- money in is positive, money out negative
  balance     numeric(12,2),
  category    text,                          -- your choice; empty means "work it out automatically"
  seq         int not null default 0,
  primary key (user_id, id)
);
create table if not exists public.money_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data    jsonb not null default '{}'::jsonb
);
alter table public.money_tx       enable row level security;
alter table public.money_settings enable row level security;
drop policy if exists "own money" on public.money_tx;
create policy "own money" on public.money_tx for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "own money settings" on public.money_settings;
create policy "own money settings" on public.money_settings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.money_tx, public.money_settings from anon;
grant select, insert, update, delete on public.money_tx, public.money_settings to authenticated;

-- ---- Images in notes: a private bucket; each account only sees its own folder ----
insert into storage.buckets (id, name, public) values ('files', 'files', false) on conflict (id) do nothing;
drop policy if exists "own files" on storage.objects;
create policy "own files" on storage.objects for all to authenticated
  using (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = (select auth.uid())::text);
