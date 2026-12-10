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
