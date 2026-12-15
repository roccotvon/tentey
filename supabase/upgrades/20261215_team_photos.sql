-- A team picture. A small square JPEG stored inline as a data URI (the app shrinks it to 256 px
-- before upload, about 20 KB), so it needs no storage bucket and follows the team's own rules:
-- members see it, the owner changes it ("owners rename teams" covers updates).
alter table public.teams add column if not exists photo text
  check (photo is null or (photo like 'data:image/jpeg;base64,%' and char_length(photo) <= 120000));
