begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.course_contents
  add column read_along_pdf_id uuid references public.course_pdfs (id) on delete set null;

comment on column public.course_contents.read_along_pdf_id is
  'Existing PDF selected for read-along recording; null disables the feature.';

commit;
