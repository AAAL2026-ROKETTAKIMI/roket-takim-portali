create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  name text not null,
  team_role text not null check (team_role in ('Yazılım', 'Elektronik', 'Mekanik', 'Aviyonik', 'Tasarım', 'Diğer')),
  is_admin boolean not null default false,
  is_approved boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists is_approved boolean not null default true;
alter table public.profiles
  alter column is_approved set default false;

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  title text not null check (char_length(title) <= 100),
  description text not null check (char_length(description) <= 1500),
  image_path text,
  presentation_path text,
  presentation_name text,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.posts
  add column if not exists presentation_path text;
alter table public.posts
  add column if not exists presentation_name text;
alter table public.posts
  add column if not exists attachments jsonb not null default '[]'::jsonb;

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  task text not null,
  description text not null check (char_length(description) <= 500),
  unique (user_id, date)
);

create table if not exists public.team_assistant_rate_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0
);

create table if not exists public.team_directory (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  team_role text not null check (team_role in ('Yazılım', 'Elektronik', 'Mekanik', 'Aviyonik', 'Tasarım', 'Diğer')),
  pr_roles text[] not null default '{}'::text[],
  image_path text,
  created_at timestamptz not null default now()
);

alter table public.team_directory
  add column if not exists pr_roles text[] not null default '{}'::text[];

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, name, team_role)
  values (
    new.id,
    lower(new.raw_user_meta_data ->> 'username'),
    btrim(new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'team_role'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_team_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_admin and is_approved
  );
$$;

create or replace function public.is_team_approved()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and is_approved
  );
$$;

create or replace function public.consume_team_assistant_request()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_count integer;
begin
  if not public.is_team_approved() then
    return false;
  end if;

  insert into public.team_assistant_rate_limits as limits (user_id, window_started_at, request_count)
  values ((select auth.uid()), now(), 1)
  on conflict (user_id) do update
  set window_started_at = case
        when limits.window_started_at <= now() - interval '1 hour' then now()
        else limits.window_started_at
      end,
      request_count = case
        when limits.window_started_at <= now() - interval '1 hour' then 1
        else least(limits.request_count + 1, 21)
      end
  returning limits.request_count into current_count;

  return current_count <= 20;
end;
$$;

create or replace function public.approve_team_member(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_team_admin() then
    raise exception 'Yönetici yetkisi gerekli.';
  end if;
  if target_user_id = (select auth.uid()) then
    raise exception 'Kendi hesabınızı bu panelden onaylayamazsınız.';
  end if;
  update public.profiles
  set is_approved = true
  where id = target_user_id and not is_admin and not is_approved;
  if not found then
    raise exception 'Onay bekleyen hesap bulunamadı.';
  end if;
end;
$$;

create or replace function public.admin_delete_member(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_team_admin() then
    raise exception 'Yönetici yetkisi gerekli.';
  end if;
  if target_user_id = (select auth.uid()) then
    raise exception 'Kendi hesabınızı bu panelden silemezsiniz.';
  end if;
  delete from auth.users where id = target_user_id;
end;
$$;

revoke all on function public.is_team_admin() from public;
grant execute on function public.is_team_admin() to authenticated;
revoke all on function public.is_team_approved() from public;
grant execute on function public.is_team_approved() to authenticated;
revoke all on function public.consume_team_assistant_request() from public;
grant execute on function public.consume_team_assistant_request() to authenticated;
revoke all on function public.approve_team_member(uuid) from public;
grant execute on function public.approve_team_member(uuid) to authenticated;
revoke all on function public.admin_delete_member(uuid) from public;
grant execute on function public.admin_delete_member(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.attendance enable row level security;
alter table public.team_directory enable row level security;
alter table public.team_assistant_rate_limits enable row level security;

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (name, team_role) on public.profiles to authenticated;
revoke all on public.posts from anon, authenticated;
grant select, insert, update, delete on public.posts to authenticated;
revoke all on public.attendance from anon, authenticated;
grant select, insert, update, delete on public.attendance to authenticated;
revoke all on public.team_directory from anon, authenticated;
grant select, insert, update, delete on public.team_directory to authenticated;
revoke all on public.team_assistant_rate_limits from anon, authenticated;

drop policy if exists "Approved members can read team directory" on public.team_directory;
create policy "Approved members can read team directory"
  on public.team_directory for select to authenticated
  using (public.is_team_approved());

drop policy if exists "Admins can add team directory members" on public.team_directory;
create policy "Admins can add team directory members"
  on public.team_directory for insert to authenticated
  with check (public.is_team_admin());

drop policy if exists "Admins can update team directory members" on public.team_directory;
create policy "Admins can update team directory members"
  on public.team_directory for update to authenticated
  using (public.is_team_admin())
  with check (public.is_team_admin());

drop policy if exists "Admins can delete team directory members" on public.team_directory;
create policy "Admins can delete team directory members"
  on public.team_directory for delete to authenticated
  using (public.is_team_admin());

drop policy if exists "Team members can read profiles" on public.profiles;
create policy "Team members can read profiles"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or public.is_team_admin()
    or (is_approved and public.is_team_approved())
  );

drop policy if exists "Members can update own profile" on public.profiles;
create policy "Members can update own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Team members can read posts" on public.posts;
create policy "Team members can read posts"
  on public.posts for select to authenticated
  using (public.is_team_approved());

drop policy if exists "Members can create own posts" on public.posts;
create policy "Members can create own posts"
  on public.posts for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_team_approved());

drop policy if exists "Members can update own posts" on public.posts;
create policy "Members can update own posts"
  on public.posts for update to authenticated
  using (user_id = (select auth.uid()) and public.is_team_approved())
  with check (user_id = (select auth.uid()) and public.is_team_approved());

drop policy if exists "Members or admins can delete posts" on public.posts;
create policy "Members or admins can delete posts"
  on public.posts for delete to authenticated
  using (
    public.is_team_approved()
    and (user_id = (select auth.uid()) or public.is_team_admin())
  );

drop policy if exists "Team members can read attendance" on public.attendance;
create policy "Team members can read attendance"
  on public.attendance for select to authenticated
  using (public.is_team_approved());

drop policy if exists "Members can create own attendance" on public.attendance;
create policy "Members can create own attendance"
  on public.attendance for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_team_approved());

drop policy if exists "Members can update own attendance" on public.attendance;
create policy "Members can update own attendance"
  on public.attendance for update to authenticated
  using (user_id = (select auth.uid()) and public.is_team_approved())
  with check (user_id = (select auth.uid()) and public.is_team_approved());

drop policy if exists "Members or admins can delete attendance" on public.attendance;
create policy "Members or admins can delete attendance"
  on public.attendance for delete to authenticated
  using (
    public.is_team_approved()
    and (user_id = (select auth.uid()) or public.is_team_admin())
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'team-images',
  'team-images',
  true,
  52428800,
  array['image/jpeg', 'image/png', 'image/gif', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'team-files',
  'team-files',
  true,
  52428800,
  array[
    'application/pdf',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.oasis.opendocument.presentation',
    'application/vnd.apple.keynote',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
    'application/x-zip-compressed'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Team images are public" on storage.objects;
create policy "Team images are public"
  on storage.objects for select to public
  using (bucket_id = 'team-images');

drop policy if exists "Members can upload own team images" on storage.objects;
create policy "Members can upload own team images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'team-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.is_team_approved()
  );

drop policy if exists "Members or admins can delete team images" on storage.objects;
create policy "Members or admins can delete team images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'team-images'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.is_team_admin()
    )
    and public.is_team_approved()
  );

drop policy if exists "Team files are public" on storage.objects;
create policy "Team files are public"
  on storage.objects for select to public
  using (bucket_id = 'team-files');

drop policy if exists "Members can upload own team files" on storage.objects;
create policy "Members can upload own team files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'team-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.is_team_approved()
  );

drop policy if exists "Members or admins can delete team files" on storage.objects;
create policy "Members or admins can delete team files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'team-files'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.is_team_admin()
    )
    and public.is_team_approved()
  );

-- Grants admin access only to the explicitly listed accounts; it does not trust public signup metadata.
update public.profiles
set is_admin = true, is_approved = true
where username in ('bayramyesilbas', 'caliciomerefe');
