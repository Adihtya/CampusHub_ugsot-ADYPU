-- =============================================================================
-- Migration: 20261126220000_repair_auth_and_profiles.sql
-- Repair Authentication & Profiles:
-- 1. Resilient profile creation trigger on auth.users (prevents sign-up aborts)
-- 2. Grant update privileges on extended profile fields to authenticated role
-- 3. Grant insert privilege with RLS self-insert policy for authenticated users
-- 4. Grant select on public profiles to anon and authenticated users
-- 5. Safe backfill for existing auth users missing profile records
-- =============================================================================

-- 1. Resilient trigger function for new auth users
create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, course_year)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.raw_user_meta_data ->> 'course_year'
  )
  on conflict (id) do update
  set email = excluded.email,
      full_name = case when excluded.full_name <> '' then excluded.full_name else public.profiles.full_name end,
      course_year = coalesce(excluded.course_year, public.profiles.course_year),
      updated_at = now();
  return new;
exception
  when unique_violation then
    -- If email unique constraint is violated due to an orphaned profile record, re-link to new auth id
    begin
      update public.profiles
      set id = new.id,
          full_name = case when coalesce(new.raw_user_meta_data ->> 'full_name', '') <> '' then new.raw_user_meta_data ->> 'full_name' else public.profiles.full_name end,
          course_year = coalesce(new.raw_user_meta_data ->> 'course_year', public.profiles.course_year),
          updated_at = now()
      where email = lower(coalesce(new.email, ''));
    exception when others then
      -- Fall through
      null;
    end;
    return new;
  when others then
    -- Never abort auth user creation; self-healing in application will ensure profile exists
    return new;
end;
$$;

-- Ensure trigger is active on auth.users
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

-- 2. Grant UPDATE privileges on user-modifiable profile fields to authenticated users
grant update (
  full_name,
  course_year,
  github_username,
  skills,
  bio,
  interests,
  goals,
  onboarding_completed,
  is_profile_private,
  updated_at
) on public.profiles to authenticated;

-- 3. Grant INSERT privilege and add RLS policy so authenticated users can create their own profile record if missing
grant insert on public.profiles to authenticated;

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles for insert
  to authenticated
  with check (
    id = auth.uid()
    and (role = 'student' or role is null)
  );

-- 4. Grant SELECT privilege on profiles to anon and authenticated, with RLS respecting privacy
grant select on public.profiles to anon, authenticated;

drop policy if exists "Profiles are visible to their owner and organizers" on public.profiles;
drop policy if exists "Public profiles are readable by campus users" on public.profiles;

create policy "Public profiles are readable by campus users"
  on public.profiles for select
  to anon, authenticated
  using (
    id = auth.uid()
    or is_profile_private = false
    or is_profile_private is null
    or (select public.is_event_organizer())
  );

-- 5. Backfill profiles for existing auth users missing a profile record
insert into public.profiles (id, email, full_name, course_year)
select
  u.id,
  lower(u.email),
  coalesce(u.raw_user_meta_data ->> 'full_name', ''),
  u.raw_user_meta_data ->> 'course_year'
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null and u.email is not null
on conflict (id) do nothing
on conflict (email) do nothing;

-- 6. Defense-in-depth trigger: prevent non-organizers from altering role or moderation fields
create or replace function public.protect_sensitive_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (NEW.id is distinct from OLD.id) then
    raise exception 'Unauthorized: Profile ID cannot be altered.';
  end if;
  if (NEW.email is distinct from OLD.email) then
    raise exception 'Unauthorized: Email cannot be altered directly.';
  end if;

  if (
    NEW.role is distinct from OLD.role or
    NEW.is_suspended is distinct from OLD.is_suspended or
    NEW.warning_count is distinct from OLD.warning_count or
    NEW.suspension_reason is distinct from OLD.suspension_reason or
    NEW.is_hidden_from_leaderboard is distinct from OLD.is_hidden_from_leaderboard
  ) then
    if not exists (
      select 1 from public.profiles
      where id = auth.uid() and role = 'organizer'
    ) then
      raise exception 'Unauthorized: Only organizers can modify administrative or moderation fields.';
    end if;
  end if;

  return NEW;
end;
$$;

drop trigger if exists trg_protect_sensitive_profile_fields on public.profiles;
create trigger trg_protect_sensitive_profile_fields
  before update on public.profiles
  for each row
  execute function public.protect_sensitive_profile_fields();

-- 7. Privileged RPC for organizers to perform moderation actions safely
create or replace function public.admin_moderate_user(
  target_user_id uuid,
  action text,
  reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_role text;
begin
  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role <> 'organizer' then
    raise exception 'Unauthorized: Only organizers can perform moderation actions.';
  end if;

  if action = 'warn' then
    update public.profiles
    set warning_count = coalesce(warning_count, 0) + 1,
        updated_at = now()
    where id = target_user_id;
  elsif action = 'suspend' then
    update public.profiles
    set is_suspended = true,
        suspension_reason = coalesce(reason, 'Policy violation'),
        updated_at = now()
    where id = target_user_id;
  elsif action = 'unsuspend' then
    update public.profiles
    set is_suspended = false,
        suspension_reason = null,
        updated_at = now()
    where id = target_user_id;
  elsif action = 'hide_leaderboard' then
    update public.profiles
    set is_hidden_from_leaderboard = true,
        updated_at = now()
    where id = target_user_id;
  elsif action = 'unhide_leaderboard' then
    update public.profiles
    set is_hidden_from_leaderboard = false,
        updated_at = now()
    where id = target_user_id;
  else
    raise exception 'Invalid moderation action: %', action;
  end if;
end;
$$;

grant execute on function public.admin_moderate_user(uuid, text, text) to authenticated;

