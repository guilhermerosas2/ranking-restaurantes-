-- G&B — RANKING GASTRONÔMICO SEM LOGIN
-- ATENÇÃO: qualquer pessoa que tiver o link poderá ler, inserir, alterar e excluir dados.
-- Execute em um projeto Supabase NOVO, exclusivo para este site.

create extension if not exists pgcrypto;

create table if not exists public.gb_restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  visit_date date not null,
  city text,
  photo_path text,
  general_note text,
  created_by text not null check (created_by in ('Guilherme','Bianca')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gb_ratings (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.gb_restaurants(id) on delete cascade,
  person_name text not null check (person_name in ('Guilherme','Bianca')),
  score numeric(3,1) not null check (score >= 0 and score <= 10),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, person_name)
);

create table if not exists public.gb_restaurant_photos (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.gb_restaurants(id) on delete cascade,
  photo_path text not null,
  taken_on date not null default current_date,
  created_at timestamptz not null default now()
);

-- Importa as fotos de capa já cadastradas para a nova galeria sem duplicar.
insert into public.gb_restaurant_photos (restaurant_id, photo_path, taken_on)
select r.id, r.photo_path, r.visit_date
from public.gb_restaurants r
where r.photo_path is not null and not exists (
  select 1 from public.gb_restaurant_photos p
  where p.restaurant_id = r.id and p.photo_path = r.photo_path
);

alter table public.gb_restaurants enable row level security;
alter table public.gb_ratings enable row level security;
alter table public.gb_restaurant_photos enable row level security;

drop policy if exists "Publico pode ver restaurantes G&B" on public.gb_restaurants;
create policy "Publico pode ver restaurantes G&B"
on public.gb_restaurants for select to anon, authenticated using (true);
drop policy if exists "Publico pode cadastrar restaurantes G&B" on public.gb_restaurants;
create policy "Publico pode cadastrar restaurantes G&B"
on public.gb_restaurants for insert to anon, authenticated with check (true);
drop policy if exists "Publico pode editar restaurantes G&B" on public.gb_restaurants;
create policy "Publico pode editar restaurantes G&B"
on public.gb_restaurants for update to anon, authenticated using (true) with check (true);
drop policy if exists "Publico pode excluir restaurantes G&B" on public.gb_restaurants;
create policy "Publico pode excluir restaurantes G&B"
on public.gb_restaurants for delete to anon, authenticated using (true);

drop policy if exists "Publico pode ver notas G&B" on public.gb_ratings;
create policy "Publico pode ver notas G&B"
on public.gb_ratings for select to anon, authenticated using (true);
drop policy if exists "Publico pode cadastrar notas G&B" on public.gb_ratings;
create policy "Publico pode cadastrar notas G&B"
on public.gb_ratings for insert to anon, authenticated with check (true);
drop policy if exists "Publico pode editar notas G&B" on public.gb_ratings;
create policy "Publico pode editar notas G&B"
on public.gb_ratings for update to anon, authenticated using (true) with check (true);
drop policy if exists "Publico pode excluir notas G&B" on public.gb_ratings;
create policy "Publico pode excluir notas G&B"
on public.gb_ratings for delete to anon, authenticated using (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.gb_restaurants to anon, authenticated;
grant select, insert, update, delete on public.gb_ratings to anon, authenticated;
grant select, insert, update, delete on public.gb_restaurant_photos to anon, authenticated;

drop policy if exists "Publico pode ver fotos da galeria G&B" on public.gb_restaurant_photos;
create policy "Publico pode ver fotos da galeria G&B" on public.gb_restaurant_photos for select to anon, authenticated using (true);
drop policy if exists "Publico pode adicionar fotos da galeria G&B" on public.gb_restaurant_photos;
create policy "Publico pode adicionar fotos da galeria G&B" on public.gb_restaurant_photos for insert to anon, authenticated with check (true);
drop policy if exists "Publico pode excluir fotos da galeria G&B" on public.gb_restaurant_photos;
create policy "Publico pode excluir fotos da galeria G&B" on public.gb_restaurant_photos for delete to anon, authenticated using (true);

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('gb-restaurant-photos','gb-restaurant-photos',true,8388608,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 8388608;

drop policy if exists "Publico pode ver fotos G&B" on storage.objects;
create policy "Publico pode ver fotos G&B"
on storage.objects for select to anon, authenticated using (bucket_id = 'gb-restaurant-photos');
drop policy if exists "Publico pode enviar fotos G&B" on storage.objects;
create policy "Publico pode enviar fotos G&B"
on storage.objects for insert to anon, authenticated with check (bucket_id = 'gb-restaurant-photos');
drop policy if exists "Publico pode atualizar fotos G&B" on storage.objects;
create policy "Publico pode atualizar fotos G&B"
on storage.objects for update to anon, authenticated using (bucket_id = 'gb-restaurant-photos') with check (bucket_id = 'gb-restaurant-photos');
drop policy if exists "Publico pode excluir fotos G&B" on storage.objects;
create policy "Publico pode excluir fotos G&B"
on storage.objects for delete to anon, authenticated using (bucket_id = 'gb-restaurant-photos');

-- Ative Realtime para sincronizar os dois celulares.
do $$
begin
  alter publication supabase_realtime add table public.gb_restaurants;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.gb_restaurant_photos;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.gb_ratings;
exception when duplicate_object then null;
end $$;

-- Mantém updated_at sempre correto nas duas tabelas.
create or replace function public.gb_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists gb_restaurants_touch on public.gb_restaurants;
create trigger gb_restaurants_touch before update on public.gb_restaurants
for each row execute function public.gb_touch_updated_at();

drop trigger if exists gb_ratings_touch on public.gb_ratings;
create trigger gb_ratings_touch before update on public.gb_ratings
for each row execute function public.gb_touch_updated_at();
