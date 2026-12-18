-- A profile picture. A small square JPEG stored inline as a data URI, the same as team pictures
-- (the app shrinks it to 256 px before upload, about 20 KB), so it needs no storage bucket and
-- follows the profile's own rules: every signed-in user sees it, and "you edit your own profile"
-- covers changing it.
alter table public.profiles add column if not exists photo text
  check (photo is null or (photo like 'data:image/jpeg;base64,%' and char_length(photo) <= 120000));
