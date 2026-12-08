begin;

alter table public.submission_comments
  drop constraint if exists submission_comments_image_check;

alter table public.submission_comments
  add constraint submission_comments_image_check check (
    (image_storage_path is null and image_mime_type is null and image_size_bytes is null)
    or (
      image_storage_path is not null
      and image_mime_type in ('image/jpeg', 'image/png', 'image/webp')
      and image_size_bytes between 1 and 5242880
    )
  );

commit;
