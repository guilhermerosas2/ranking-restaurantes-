-- G&B: campos novos (culinaria, preco, endereco, link, prato, "voltaria?" e notas separadas).
-- Rode UMA vez no SQL Editor do Supabase. Nao apaga nem altera nenhum dado que ja existe.
-- Rode tambem o migracao-fotos.sql (galeria) se ainda nao rodou.

alter table public.gb_restaurants
  add column if not exists cuisine text,
  add column if not exists price_range smallint check (price_range between 1 and 4),
  add column if not exists address text,
  add column if not exists website text;

alter table public.gb_ratings
  add column if not exists dish text,
  add column if not exists would_return text check (would_return in ('sim','talvez','nao')),
  add column if not exists food_score numeric(3,1) check (food_score >= 0 and food_score <= 10),
  add column if not exists service_score numeric(3,1) check (service_score >= 0 and service_score <= 10),
  add column if not exists ambience_score numeric(3,1) check (ambience_score >= 0 and ambience_score <= 10);