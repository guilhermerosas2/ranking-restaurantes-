-- G&B: galeria de fotos por restaurante.
-- Rode este arquivo uma vez no SQL Editor do Supabase. Ele nao mexe nos dados que ja existem.
-- As fotos que ja estao nos restaurantes continuam aparecendo na galeria sem precisar migrar nada.

create table if not exists public.gb_photos (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.gb_restaurants(id) on delete cascade,
  photo_path text not null,
  taken_at date,
  created_at timestamptz not null default now()
);

create index if not exists gb_photos_restaurant_idx on public.gb_photos(restaurant_id);

alter table public.gb_photos enable row level security;

drop policy if exists "Publico pode ver fotos da galeria G&B" on public.gb_photos;
create policy "Publico pode ver fotos da galeria G&B"
on public.gb_photos for select to anon, authenticated using (true);
drop policy if exists "Publico pode cadastrar fotos da galeria G&B" on public.gb_photos;
create policy "Publico pode cadastrar fotos da galeria G&B"
on public.gb_photos for insert to anon, authenticated with check (true);
drop policy if exists "Publico pode editar fotos da galeria G&B" on public.gb_photos;
create policy "Publico pode editar fotos da galeria G&B"
on public.gb_photos for update to anon, authenticated using (true) with check (true);
drop policy if exists "Publico pode excluir fotos da galeria G&B" on public.gb_photos;
create policy "Publico pode excluir fotos da galeria G&B"
on public.gb_photos for delete to anon, authenticated using (true);

grant select, insert, update, delete on public.gb_photos to anon, authenticated;
