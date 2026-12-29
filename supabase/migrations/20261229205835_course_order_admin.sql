begin;

create function public.reorder_courses_admin(
  target_camp_id uuid,
  expected_camp jsonb,
  expected_courses jsonb,
  expected_meetings jsonb,
  ordered_entries jsonb,
  expected_preview jsonb,
  sync_unlock_dates boolean
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  camp_row public.camps%rowtype;
  course_row public.courses%rowtype;
  item jsonb;
  preview_item jsonb;
  meeting_item jsonb;
  item_id uuid;
  saved_id uuid;
  seen_ids uuid[] := '{}';
  reserved_days integer[];
  planned_ids uuid[] := '{}';
  planned_days integer[] := '{}';
  planned_modes text[] := '{}';
  planned_dates timestamptz[] := '{}';
  planned_old_dates timestamptz[] := '{}';
  planned_titles text[] := '{}';
  planned_keys text[] := '{}';
  result_rows jsonb := '[]'::jsonb;
  boundary_day integer;
  next_day integer;
  max_day integer;
  course_count integer;
  movable_count integer;
  meeting_ids uuid[] := '{}';
  index_number integer;
  old_effective timestamptz;
  new_effective timestamptz;
  planned_mode text;
begin
  if not private.is_admin() then
    raise exception using errcode = '42501', message = 'admin access required';
  end if;
  if jsonb_typeof(expected_camp) <> 'object'
    or jsonb_typeof(expected_courses) <> 'array'
    or jsonb_typeof(expected_meetings) <> 'array'
    or jsonb_typeof(ordered_entries) <> 'array'
    or jsonb_typeof(expected_preview) <> 'array'
    or sync_unlock_dates is null
    or jsonb_array_length(ordered_entries) <> jsonb_array_length(expected_preview)
    or jsonb_array_length(ordered_entries) = 0 then
    raise exception using errcode = '22023', message = 'invalid course order request';
  end if;

  -- Existing editor writes do not acquire a camp advisory lock. These short table locks
  -- make the snapshot and final uniqueness checks atomic against all other writers.
  lock table public.courses, public.weekly_meetings in share row exclusive mode;

  select * into camp_row from public.camps where id = target_camp_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'camp not found'; end if;
  if (expected_camp->>'startsAt')::timestamptz is distinct from camp_row.starts_at
    or expected_camp->>'timezone' is distinct from camp_row.timezone
    or expected_camp->>'courseUnlockSchedule' is distinct from camp_row.course_unlock_schedule then
    raise exception using errcode = '40001', message = 'camp schedule changed';
  end if;

  perform 1 from public.courses where camp_id = target_camp_id for update;
  select count(*), coalesce(max(day_number), 0) into course_count, max_day
  from public.courses where camp_id = target_camp_id;
  if course_count <> jsonb_array_length(expected_courses) then
    raise exception using errcode = '40001', message = 'course list changed';
  end if;
  for item in select value from jsonb_array_elements(expected_courses) loop
    select * into course_row from public.courses
    where id = (item->>'id')::uuid and camp_id = target_camp_id;
    if not found or course_row.day_number is distinct from (item->>'dayNumber')::integer
      or course_row.updated_at is distinct from (item->>'updatedAt')::timestamptz
      or course_row.unlock_mode is distinct from item->>'unlockMode'
      or course_row.unlock_at is distinct from (item->>'unlockOverrideAt')::timestamptz
      or course_row.status is distinct from item->>'status' then
      raise exception using errcode = '40001', message = 'course changed';
    end if;
    if course_row.id = any(seen_ids) then
      raise exception using errcode = '22023', message = 'duplicate course';
    end if;
    seen_ids := array_append(seen_ids, course_row.id);
  end loop;

  if (select count(*) from public.weekly_meetings where camp_id = target_camp_id)
      <> jsonb_array_length(expected_meetings) then
    raise exception using errcode = '40001', message = 'meeting schedule changed';
  end if;
  for meeting_item in select value from jsonb_array_elements(expected_meetings) loop
    if not exists (select 1 from public.weekly_meetings
      where id = (meeting_item->>'id')::uuid and camp_id = target_camp_id
        and scheduled_at = (meeting_item->>'scheduledAt')::timestamptz)
      or (meeting_item->>'id')::uuid = any(meeting_ids) then
      raise exception using errcode = '40001', message = 'meeting schedule changed';
    end if;
    meeting_ids := array_append(meeting_ids, (meeting_item->>'id')::uuid);
  end loop;

  select coalesce(max(day_number), 0) into boundary_day
  from public.courses
  where camp_id = target_camp_id
    and (day_number = 0 or private.course_effective_unlock_at(id) <= now());
  select count(*), coalesce(min(day_number), greatest(1, boundary_day + 1))
  into movable_count, next_day
  from public.courses
  where camp_id = target_camp_id and day_number > boundary_day and day_number > 0;
  select coalesce(array_agg(day), '{}') into reserved_days
  from pg_catalog.generate_series(1, max_day) as days(day)
  where not exists (select 1 from public.courses
    where camp_id = target_camp_id and day_number = day);

  for index_number in 0..jsonb_array_length(ordered_entries) - 1 loop
    item := ordered_entries->index_number;
    preview_item := expected_preview->index_number;
    while next_day = any(reserved_days) loop next_day := next_day + 1; end loop;
    if (item->>'id') is not null then
      item_id := (item->>'id')::uuid;
      select * into course_row from public.courses
      where id = item_id and camp_id = target_camp_id and day_number > boundary_day and day_number > 0;
      if not found or item_id = any(planned_ids) then
        raise exception using errcode = '22023', message = 'invalid course order';
      end if;
      old_effective := private.course_effective_unlock_at(item_id);
      if old_effective is distinct from (preview_item->>'oldUnlockAt')::timestamptz then
        raise exception using errcode = '40001', message = 'course order preview changed';
      end if;
      planned_mode := case when course_row.unlock_mode = 'manual'
        or (not sync_unlock_dates and old_effective is not null and course_row.day_number <> next_day)
        then 'manual' else 'auto' end;
      planned_dates := array_append(planned_dates,
        case when planned_mode = 'manual' then old_effective else null end);
      planned_old_dates := array_append(planned_old_dates, old_effective);
      planned_titles := array_append(planned_titles, null);
      planned_keys := array_append(planned_keys, null);
    else
      if nullif(trim(item->>'title'), '') is null or nullif(item->>'key', '') is null then
        raise exception using errcode = '22023', message = 'new course title required';
      end if;
      item_id := null;
      planned_mode := 'auto';
      planned_dates := array_append(planned_dates, null);
      planned_old_dates := array_append(planned_old_dates, null);
      planned_titles := array_append(planned_titles, trim(item->>'title'));
      if item->>'key' = any(planned_keys) then
        raise exception using errcode = '22023', message = 'duplicate new course';
      end if;
      planned_keys := array_append(planned_keys, item->>'key');
    end if;
    if preview_item->>'id' is distinct from item->>'id'
      or preview_item->>'key' is distinct from item->>'key'
      or (preview_item->>'newDay')::integer is distinct from next_day
      or preview_item->>'newUnlockMode' is distinct from planned_mode then
      raise exception using errcode = '40001', message = 'course order preview changed';
    end if;
    planned_ids := array_append(planned_ids, item_id);
    planned_days := array_append(planned_days, next_day);
    planned_modes := array_append(planned_modes, planned_mode);
    next_day := next_day + 1;
  end loop;
  if (select count(*) from public.courses
    where camp_id = target_camp_id and day_number > boundary_day and day_number > 0
      and not (id = any(array_remove(planned_ids, null)))) > 0 then
    raise exception using errcode = '22023', message = 'course missing from order';
  end if;
  if (select count(*) from pg_catalog.unnest(planned_ids) as planned(id)
    where planned.id is not null) <> movable_count then
    raise exception using errcode = '22023', message = 'course count changed';
  end if;

  -- Move through unused high day numbers to satisfy the existing immediate unique constraint.
  for index_number in 1..array_length(planned_ids, 1) loop
    if planned_ids[index_number] is not null then
      update public.courses set day_number = max_day + array_length(planned_ids, 1) + index_number
      where id = planned_ids[index_number] and camp_id = target_camp_id;
    end if;
  end loop;
  for index_number in 1..array_length(planned_ids, 1) loop
    if planned_ids[index_number] is null then
      insert into public.courses (camp_id, day_number, italian_title, status, created_by, updated_by)
      values (target_camp_id, planned_days[index_number], planned_titles[index_number],
        'draft', auth.uid(), auth.uid()) returning id into saved_id;
      insert into public.course_contents (course_id, reading_text, recording_assignment_enabled,
        photo_assignment_enabled, updated_by)
      values (saved_id, null, false, false, auth.uid());
    else
      saved_id := planned_ids[index_number];
      update public.courses set day_number = planned_days[index_number],
        unlock_mode = planned_modes[index_number], unlock_at = planned_dates[index_number],
        updated_by = auth.uid(), updated_at = now()
      where id = saved_id and camp_id = target_camp_id;
    end if;
    new_effective := private.course_effective_unlock_at(saved_id);
    preview_item := expected_preview->(index_number - 1);
    if new_effective is distinct from (preview_item->>'newUnlockAt')::timestamptz then
      raise exception using errcode = '40001', message = 'unlock date preview changed';
    end if;
    if new_effective is not null and exists (
      select 1 from public.weekly_meetings
      where camp_id = target_camp_id
        and (scheduled_at at time zone camp_row.timezone)::date
          = (new_effective at time zone camp_row.timezone)::date
        and (planned_old_dates[index_number] at time zone camp_row.timezone)::date
          is distinct from (new_effective at time zone camp_row.timezone)::date
    ) then
      raise exception using errcode = '22023', message = 'course unlock conflicts with meeting';
    end if;
    if new_effective <= now() and planned_old_dates[index_number] > now() then
      raise exception using errcode = '22023', message = 'course would unlock immediately';
    end if;
    if new_effective <= now() and planned_ids[index_number] is null then
      raise exception using errcode = '22023', message = 'new course would unlock immediately';
    end if;
    result_rows := result_rows || jsonb_build_array(jsonb_build_object(
      'id', saved_id, 'key', planned_keys[index_number], 'dayNumber', planned_days[index_number]));
  end loop;
  return result_rows;
end;
$$;

revoke all on function public.reorder_courses_admin(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)
  from public, anon;
grant execute on function public.reorder_courses_admin(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)
  to authenticated;

commit;
