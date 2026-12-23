-- Galeria com nome e descrição do prato. Rode uma vez no SQL Editor do Supabase.
alter table public.gb_photos add column if not exists dish text;
alter table public.gb_photos add column if not exists description text;
