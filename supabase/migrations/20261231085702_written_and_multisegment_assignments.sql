begin;

alter table public.course_contents add column written_requirement text
  check (written_requirement in ('photo', 'text', 'either', 'none'));
comment on column public.course_contents.written_requirement is
  'Null preserves each existing course photo requirement; new courses explicitly choose a mode.';

alter table public.student_assignment_submissions
  add column text_content text not null default '' check (char_length(text_content) <= 10000),
  add column edited_at timestamptz,
  add column deleted_at timestamptz,
  add column last_edit_token uuid;
do $migration$
declare old_check text;
begin
  select c.conname into old_check from pg_catalog.pg_constraint c
  where c.conrelid = 'public.student_assignment_submissions'::regclass and c.contype = 'c'
    and pg_catalog.pg_get_constraintdef(c.oid) ilike '%has_recording%'
    and pg_catalog.pg_get_constraintdef(c.oid) ilike '%photo_count%'
  limit 1;
  if old_check is not null then
    execute format('alter table public.student_assignment_submissions drop constraint %I', old_check);
  end if;
end;
$migration$;
alter table public.student_assignment_submissions
  add constraint student_assignment_has_content check (has_recording or photo_count > 0 or char_length(trim(text_content)) > 0);

alter table public.student_submissions
  drop constraint if exists student_submissions_assignment_submission_id_key;
do $migration$
declare old_unique text;
begin
  select c.conname into old_unique from pg_catalog.pg_constraint c
  where c.conrelid = 'public.student_submissions'::regclass and c.contype = 'u'
    and pg_catalog.pg_get_constraintdef(c.oid) ilike '%(assignment_submission_id)%'
  limit 1;
  if old_unique is not null then execute format('alter table public.student_submissions drop constraint %I', old_unique); end if;
end;
$migration$;
alter table public.student_submissions
  add column position integer not null default 1 check (position between 1 and 3),
  add column is_active boolean not null default true,
  add column deleted_at timestamptz;
create unique index student_assignment_active_recording_position
  on public.student_submissions (assignment_submission_id, position)
  where assignment_submission_id is not null and is_active;

alter table public.student_submission_photos add column is_active boolean not null default true;
alter table public.student_submission_photos
  drop constraint if exists student_submission_photos_submission_id_position_key;
do $migration$
declare old_unique text;
begin
  select c.conname into old_unique from pg_catalog.pg_constraint c
  where c.conrelid = 'public.student_submission_photos'::regclass and c.contype = 'u'
    and pg_catalog.pg_get_constraintdef(c.oid) ilike '%(submission_id, position)%'
  limit 1;
  if old_unique is not null then execute format('alter table public.student_submission_photos drop constraint %I', old_unique); end if;
end;
$migration$;
create unique index student_assignment_active_photo_position
  on public.student_submission_photos (submission_id, position) where is_active;
alter table public.student_photo_submissions add column deleted_at timestamptz;

-- Keep the existing submission and deletion grants until the new app is deployed.
-- The new routes use checked RPCs and preserve media; old deployed routes must still work.

create or replace function private.student_media_object_is_stored(target_bucket text, target_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case target_bucket
    when 'student-recordings' then exists (
      select 1 from public.student_submissions s
      where s.storage_path = target_path or s.playback_storage_path = target_path)
    when 'student-homework-photos' then exists (
      select 1 from public.student_submission_photos p where p.storage_path = target_path)
    else false end;
$$;
revoke all on function private.student_media_object_is_stored(text,text) from public, anon;
grant execute on function private.student_media_object_is_stored(text,text) to authenticated;

create or replace function private.can_read_student_assignment(target_assignment_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.student_assignment_submissions a
    where a.id = target_assignment_id and a.deleted_at is null and (
      private.is_admin() or a.user_id = (select auth.uid()) or (
        a.visibility = 'public' and private.is_active_camp_member(a.camp_id)
        and private.is_active_camp_user(a.camp_id, a.user_id)
      )
    )
  );
$$;

drop policy if exists "student_submissions_select_visible" on public.student_submissions;
create policy "student_submissions_select_visible" on public.student_submissions
for select to authenticated using (
  is_active and deleted_at is null and
  (assignment_submission_id is null or private.can_read_student_assignment(assignment_submission_id))
  and (private.is_admin() or user_id = (select auth.uid()) or (
    visibility = 'public' and private.is_active_camp_member(camp_id)
    and private.is_active_camp_user(camp_id, user_id)
  ))
);

alter table public.submission_encouragements alter column submission_id drop not null;
alter table public.submission_encouragements
  add column assignment_submission_id uuid references public.student_assignment_submissions(id) on delete cascade,
  add constraint encouragement_exactly_one_target check (
    (submission_id is not null) <> (assignment_submission_id is not null)
  );
create unique index submission_encouragements_assignment_user_key
  on public.submission_encouragements(assignment_submission_id, user_id)
  where assignment_submission_id is not null;
create unique index submission_encouragements_target_user_key
  on public.submission_encouragements(coalesce(assignment_submission_id, submission_id), user_id);

create or replace function private.can_interact_with_public_assignment(
  target_assignment_id uuid, target_user_id uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.student_assignment_submissions a
    where a.id = target_assignment_id and a.deleted_at is null and a.visibility = 'public'
      and private.is_active_camp_member(a.camp_id)
      and private.is_active_camp_user(a.camp_id, a.user_id)
      and private.is_active_camp_user(a.camp_id, target_user_id)
  );
$$;
revoke all on function private.can_interact_with_public_assignment(uuid,uuid) from public, anon;
grant execute on function private.can_interact_with_public_assignment(uuid,uuid) to authenticated;

create or replace function private.can_interact_with_public_submission(
  target_submission_id uuid, target_user_id uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.student_submissions s
    where s.id = target_submission_id and s.is_active and s.deleted_at is null
      and s.visibility = 'public'
      and (s.assignment_submission_id is null or exists (
        select 1 from public.student_assignment_submissions a
        where a.id = s.assignment_submission_id and a.deleted_at is null
      ))
      and private.is_active_camp_member(s.camp_id)
      and private.is_active_camp_user(s.camp_id, s.user_id)
      and private.is_active_camp_user(s.camp_id, target_user_id)
  );
$$;

drop policy if exists "submission_encouragements_select_visible_public" on public.submission_encouragements;
create policy "submission_encouragements_select_visible_public" on public.submission_encouragements
for select to authenticated using (
  private.can_interact_with_public_submission(submission_id, user_id)
  or private.can_interact_with_public_assignment(assignment_submission_id, user_id)
  or private.can_interact_with_public_assignment(submission_id, user_id)
);
drop policy if exists "submission_encouragements_insert_own_visible_public" on public.submission_encouragements;
create policy "submission_encouragements_insert_own_visible_public" on public.submission_encouragements
for insert to authenticated with check (
  user_id = (select auth.uid()) and (
    (submission_id is not null and private.can_interact_with_public_submission(submission_id, user_id)
      and exists (select 1 from public.student_submissions s where s.id = submission_id and s.user_id <> (select auth.uid())))
    or (assignment_submission_id is not null
      and private.can_interact_with_public_assignment(assignment_submission_id, user_id)
      and exists (select 1 from public.student_assignment_submissions a
        where a.id = assignment_submission_id and a.user_id <> (select auth.uid())))
  )
);
drop policy if exists "submission_encouragements_delete_own_visible_public" on public.submission_encouragements;
create policy "submission_encouragements_delete_own_visible_public" on public.submission_encouragements
for delete to authenticated using (
  user_id = (select auth.uid()) and (
    private.can_interact_with_public_submission(submission_id, user_id)
    or private.can_interact_with_public_assignment(assignment_submission_id, user_id)
    or private.can_interact_with_public_assignment(submission_id, user_id)
  )
);

create or replace function public.save_student_assignment(
  target_assignment_id uuid,
  target_camp_id uuid,
  target_course_id uuid,
  target_edit_token uuid,
  target_text text,
  recordings_metadata jsonb,
  photos_metadata jsonb,
  retained_recordings jsonb,
  retained_photos jsonb,
  editing boolean
)
returns table (assignment_id uuid, assignment_version integer, new_recording_ids uuid[])
language plpgsql security definer
set search_path = pg_catalog, public, private, storage
as $$
declare
  learner uuid := (select auth.uid());
  requirement record;
  existing record;
  photo_parent uuid;
  item jsonb;
  media_id uuid;
  media_path text;
  audio_total integer;
  photo_total integer;
  retained_audio_total integer;
  retained_photo_total integer;
  inserted_audio_ids uuid[] := '{}'::uuid[];
begin
  if learner is null or not exists (
    select 1 from public.profiles where id = learner and role = 'student' and status = 'active'
  ) then raise exception 'active student required'; end if;
  if target_edit_token is null or target_assignment_id is null or target_text is null
    or char_length(target_text) > 10000 then raise exception 'invalid assignment text'; end if;
  if jsonb_typeof(recordings_metadata) <> 'array' or jsonb_typeof(photos_metadata) <> 'array'
    or jsonb_typeof(retained_recordings) <> 'array' or jsonb_typeof(retained_photos) <> 'array'
  then raise exception 'invalid assignment materials'; end if;
  audio_total := jsonb_array_length(recordings_metadata);
  photo_total := jsonb_array_length(photos_metadata);
  retained_audio_total := jsonb_array_length(retained_recordings);
  retained_photo_total := jsonb_array_length(retained_photos);
  if audio_total + retained_audio_total > 3 or photo_total + retained_photo_total > 3 then
    raise exception 'too many assignment materials';
  end if;
  if audio_total + retained_audio_total = 0 and photo_total + retained_photo_total = 0
    and char_length(trim(target_text)) = 0 then raise exception 'assignment is empty'; end if;

  select c.id, cc.recording_assignment_required, cc.photo_assignment_required,
    coalesce(cc.written_requirement, case when cc.photo_assignment_required then 'photo' else 'none' end) as written_requirement,
    cc.no_checkin_required into requirement
  from public.courses c join public.course_contents cc on cc.course_id = c.id
  where c.id = target_course_id and c.camp_id = target_camp_id
    and private.can_read_course_content(c.id);
  if not found then raise exception 'course is unavailable'; end if;
  if not requirement.no_checkin_required then
    if requirement.recording_assignment_required and audio_total + retained_audio_total = 0 then
      raise exception 'required recording is missing'; end if;
    if requirement.photo_assignment_required and requirement.written_requirement = 'photo'
      and photo_total + retained_photo_total = 0 then raise exception 'required photo is missing'; end if;
    if requirement.written_requirement = 'text' and char_length(trim(target_text)) = 0 then
      raise exception 'required text is missing'; end if;
    if requirement.written_requirement = 'either' and requirement.photo_assignment_required
      and photo_total + retained_photo_total = 0 and char_length(trim(target_text)) = 0 then
      raise exception 'required written output is missing'; end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_assignment_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(target_course_id::text || ':' || learner::text || ':active-assignment', 0));
  select * into existing from public.student_assignment_submissions
    where id = target_assignment_id for update;
  if editing then
    if not found or existing.user_id <> learner or existing.camp_id <> target_camp_id
      or existing.course_id <> target_course_id or existing.deleted_at is not null then
      raise exception 'assignment is unavailable'; end if;
    if existing.last_edit_token = target_edit_token then
      return query select existing.id, existing.version, '{}'::uuid[]; return;
    end if;
  elsif found then
    if existing.user_id <> learner or existing.camp_id <> target_camp_id
      or existing.course_id <> target_course_id or existing.deleted_at is not null then
      raise exception 'assignment id conflict'; end if;
    return query select existing.id, existing.version, '{}'::uuid[]; return;
  end if;

  if not editing and (retained_audio_total > 0 or retained_photo_total > 0) then
    raise exception 'new assignment cannot retain media'; end if;
  if not editing and exists (select 1 from public.student_assignment_submissions a
    where a.course_id = target_course_id and a.user_id = learner and a.deleted_at is null) then
    raise exception 'edit the existing assignment'; end if;
  if editing then
    if (select count(*) from public.student_submissions s
        where s.assignment_submission_id = target_assignment_id and s.is_active
          and s.id in (select (value->>'id')::uuid from jsonb_array_elements(retained_recordings))) <> retained_audio_total
      then raise exception 'recording selection is invalid'; end if;
    if (select count(*) from public.student_submission_photos p
        join public.student_photo_submissions ps on ps.id = p.submission_id
        where ps.assignment_submission_id = target_assignment_id and p.is_active
          and p.id in (select (value->>'id')::uuid from jsonb_array_elements(retained_photos))) <> retained_photo_total
      then raise exception 'photo selection is invalid'; end if;
  end if;

  for item in select value from jsonb_array_elements(recordings_metadata) loop
    media_id := (item->>'id')::uuid;
    media_path := item->>'storage_path';
    if media_id is null or (storage.foldername(media_path))[1] <> target_camp_id::text
      or (storage.foldername(media_path))[2] <> learner::text
      or (storage.foldername(media_path))[3] <> media_id::text
      or not exists (select 1 from storage.objects where bucket_id = 'student-recordings' and name = media_path)
      or (item->>'duration_seconds')::numeric > 300
      or (item->>'duration_seconds')::numeric < 0
    then raise exception 'invalid recording object'; end if;
  end loop;
  for item in select value from jsonb_array_elements(photos_metadata) loop
    media_path := item->>'storage_path';
    if (storage.foldername(media_path))[1] <> target_camp_id::text
      or (storage.foldername(media_path))[2] <> learner::text
      or (storage.foldername(media_path))[3] <> target_course_id::text
      or (storage.foldername(media_path))[4] <> target_assignment_id::text
      or not exists (select 1 from storage.objects where bucket_id = 'student-homework-photos' and name = media_path)
    then raise exception 'invalid photo object'; end if;
  end loop;

  if editing then
    update public.student_submissions set is_active = false
      where assignment_submission_id = target_assignment_id and is_active;
    update public.student_submission_photos set is_active = false
      where submission_id in (select id from public.student_photo_submissions
        where assignment_submission_id = target_assignment_id) and is_active;
  else
    insert into public.student_assignment_submissions
      (id, camp_id, course_id, user_id, visibility, has_recording, photo_count, text_content, last_edit_token)
    values (target_assignment_id, target_camp_id, target_course_id, learner, 'public',
      audio_total > 0, photo_total, target_text, target_edit_token);
  end if;

  for item in select value from jsonb_array_elements(retained_recordings) loop
    update public.student_submissions set is_active = true,
      position = (item->>'position')::integer
    where id = (item->>'id')::uuid and assignment_submission_id = target_assignment_id;
  end loop;
  for item in select value from jsonb_array_elements(recordings_metadata) loop
    media_id := (item->>'id')::uuid;
    insert into public.student_submissions
      (id, camp_id, course_id, user_id, storage_path, file_name, mime_type,
       size_bytes, duration_seconds, visibility, assignment_submission_id, position)
    values (media_id, target_camp_id, target_course_id, learner, item->>'storage_path',
      left(item->>'file_name', 255), item->>'mime_type', (item->>'size_bytes')::bigint,
      (item->>'duration_seconds')::numeric, coalesce(existing.visibility, 'public'), target_assignment_id,
      (item->>'position')::integer);
    inserted_audio_ids := array_append(inserted_audio_ids, media_id);
  end loop;

  select id into photo_parent from public.student_photo_submissions
    where assignment_submission_id = target_assignment_id;
  if photo_parent is null and photo_total > 0 then
    photo_parent := target_assignment_id;
    insert into public.student_photo_submissions
      (id, camp_id, course_id, user_id, assignment_submission_id)
    values (photo_parent, target_camp_id, target_course_id, learner, target_assignment_id);
  end if;
  for item in select value from jsonb_array_elements(retained_photos) loop
    update public.student_submission_photos set is_active = true,
      position = (item->>'position')::integer
    where id = (item->>'id')::uuid and submission_id = photo_parent;
  end loop;
  for item in select value from jsonb_array_elements(photos_metadata) loop
    insert into public.student_submission_photos
      (id, submission_id, storage_path, file_name, mime_type, size_bytes, position)
    values ((item->>'id')::uuid, photo_parent, item->>'storage_path',
      left(item->>'file_name', 255), item->>'mime_type', (item->>'size_bytes')::bigint,
      (item->>'position')::integer);
  end loop;

  update public.student_assignment_submissions set
    has_recording = audio_total + retained_audio_total > 0,
    photo_count = photo_total + retained_photo_total,
    text_content = target_text,
    last_edit_token = target_edit_token,
    edited_at = case when editing then now() else null end
  where id = target_assignment_id;
  return query select a.id, a.version, inserted_audio_ids
    from public.student_assignment_submissions a where a.id = target_assignment_id;
end;
$$;
revoke all on function public.save_student_assignment(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,boolean)
  from public, anon;
grant execute on function public.save_student_assignment(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,boolean)
  to authenticated;

create or replace function public.remove_student_assignment(target_assignment_id uuid, target_camp_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare learner uuid := (select auth.uid());
begin
  if learner is null or not exists (select 1 from public.profiles
    where id = learner and role = 'student' and status = 'active') then raise exception 'active student required'; end if;
  update public.student_assignment_submissions set deleted_at = now()
    where id = target_assignment_id and camp_id = target_camp_id
      and user_id = learner and deleted_at is null;
  if not found then return false; end if;
  update public.student_submissions set is_active = false
    where assignment_submission_id = target_assignment_id;
  update public.student_submission_photos set is_active = false
    where submission_id in (select id from public.student_photo_submissions
      where assignment_submission_id = target_assignment_id);
  return true;
end;
$$;
revoke all on function public.remove_student_assignment(uuid,uuid) from public, anon;
grant execute on function public.remove_student_assignment(uuid,uuid) to authenticated;

create or replace function public.remove_legacy_student_submission(
  target_submission_id uuid, target_camp_id uuid, target_kind text
)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare learner uuid := (select auth.uid());
begin
  if learner is null or not exists (select 1 from public.profiles
    where id = learner and role = 'student' and status = 'active')
    or not private.is_active_camp_member(target_camp_id) then
    raise exception 'active student required'; end if;
  if target_kind = 'recording' then
    update public.student_submissions set deleted_at = now(), is_active = false
      where id = target_submission_id and camp_id = target_camp_id and user_id = learner
        and assignment_submission_id is null and deleted_at is null;
  elsif target_kind = 'photo' then
    update public.student_photo_submissions set deleted_at = now()
      where id = target_submission_id and camp_id = target_camp_id and user_id = learner
        and assignment_submission_id is null and deleted_at is null;
  else raise exception 'invalid submission kind'; end if;
  return found;
end;
$$;
revoke all on function public.remove_legacy_student_submission(uuid,uuid,text) from public, anon;
grant execute on function public.remove_legacy_student_submission(uuid,uuid,text) to authenticated;

create or replace function public.get_camp_completed_assignment_count(target_camp_id uuid)
returns bigint language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or target_camp_id is null
    or not private.is_active_camp_member(target_camp_id) then
    raise exception 'active camp membership required'; end if;
  return (
    with materials as (
      select a.user_id, a.course_id, a.has_recording as has_recording,
        a.photo_count > 0 as has_photo, char_length(trim(a.text_content)) > 0 as has_text
      from public.student_assignment_submissions a
      where a.camp_id = target_camp_id and a.deleted_at is null
      union all
      select s.user_id, s.course_id, true, false, false
      from public.student_submissions s
      where s.camp_id = target_camp_id and s.assignment_submission_id is null
        and s.deleted_at is null and s.is_active
      union all
      select p.user_id, p.course_id, false, true, false
      from public.student_photo_submissions p
      where p.camp_id = target_camp_id and p.assignment_submission_id is null
        and p.deleted_at is null
    ), counted as (
      select user_id, course_id, bool_or(has_recording) as has_recording,
        bool_or(has_photo) as has_photo, bool_or(has_text) as has_text
      from materials group by user_id, course_id
    )
    select count(*) from counted m
    join public.course_contents c on c.course_id = m.course_id
    where not c.no_checkin_required
      and (not c.recording_assignment_required or m.has_recording)
      and (case coalesce(c.written_requirement,
        case when c.photo_assignment_required then 'photo' else 'none' end)
        when 'photo' then not c.photo_assignment_required or m.has_photo
        when 'text' then m.has_text
        when 'either' then not c.photo_assignment_required or m.has_photo or m.has_text
        else true end)
  );
end;
$$;

commit;
