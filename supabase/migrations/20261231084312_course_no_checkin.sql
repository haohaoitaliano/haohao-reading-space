begin;

alter table public.course_contents
  add column no_checkin_required boolean not null default false,
  add column previous_recording_assignment_required boolean not null default false,
  add column previous_photo_assignment_required boolean not null default false,
  alter column recording_assignment_required set default true,
  alter column photo_assignment_required set default true;

comment on column public.course_contents.no_checkin_required is
  'Exclude this course from check-in progress while allowing optional submissions.';

commit;
