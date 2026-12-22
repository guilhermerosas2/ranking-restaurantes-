-- G&B: limpeza dos dados que ja estao cadastrados.
-- Rode DEPOIS do migracao-melhorias.sql e AOS POUCOS: um bloco por vez.
-- Cada bloco tem um SELECT para voce ver o que vai mudar antes do UPDATE.
-- Nada aqui apaga restaurante ou nota.

-- ========== 1. Ver como esta hoje ==========
select id, name, city, address from public.gb_restaurants order by name;
select city, count(*) from public.gb_restaurants group by city order by city;

-- ========== 2. Grafias provaveis (itens 14 e 16) ==========
select id, name from public.gb_restaurants where name ilike '%stake%' or name ilike '%burguer%';
update public.gb_restaurants set name = replace(name, 'Stake', 'Steak') where name ilike '%rio sul stake%';
update public.gb_restaurants set name = replace(name, 'Burguer', 'Burger') where name ilike '%monza burguer%';
update public.gb_restaurants set city = 'Câmara' where city ilike 'camara';

-- ========== 3. Maiusculas nos nomes: "Paulo pizza" vira "Paulo Pizza" ==========
create or replace function public.gb_title_case(t text) returns text
language plpgsql immutable as $$
declare
  w text; i int := 0; res text := ''; prefix text; rest text;
  small text[] := array['de','da','do','das','dos','e','a','o','na','no','nas','nos','em','com','para','por'];
begin
  foreach w in array regexp_split_to_array(btrim(coalesce(t,'')), '\s+') loop
    i := i + 1;
    if w ~ '[A-ZÀ-Ý]' or (i > 1 and w = any(small)) or w = '' then
      null;
    else
      prefix := coalesce(substring(w from '^[^[:alpha:]]*'), '');
      rest := substr(w, length(prefix) + 1);
      w := prefix || upper(left(rest, 1)) || substr(rest, 2);
    end if;
    res := res || case when i > 1 then ' ' else '' end || w;
  end loop;
  return res;
end $$;

select id, name, public.gb_title_case(name) as novo from public.gb_restaurants where name <> public.gb_title_case(name);
update public.gb_restaurants set name = public.gb_title_case(name) where name <> public.gb_title_case(name);

-- ========== 4. Tirar o local de dentro do nome (item 15) ==========
-- "Kentaro (Barra Shopping)" vira nome "Kentaro" e endereco "Barra Shopping" (se o endereco estiver vazio).
select id, name, city from public.gb_restaurants where name ~ '\([^)]*\)\s*$';
update public.gb_restaurants
set address = coalesce(nullif(address, ''), btrim(substring(name from '\(([^)]*)\)\s*$'))),
    name = btrim(regexp_replace(name, '\s*\([^)]*\)\s*$', ''))
where name ~ '\([^)]*\)\s*$'
  and btrim(regexp_replace(name, '\s*\([^)]*\)\s*$', '')) <> '';

-- ========== 5. Erros de digitacao nos comentarios (item 17) ==========
select id, note from public.gb_ratings where note ilike '%sorvte%';
update public.gb_ratings set note = replace(note, 'sorvte', 'sorvete') where note ilike '%sorvte%';
update public.gb_restaurants set general_note = replace(general_note, 'sorvte', 'sorvete') where general_note ilike '%sorvte%';

-- ========== 6. Prato que esta como nome de restaurante (item 13) ==========
-- Isso precisa de decisao de vocês: so voces sabem em qual restaurante cada prato foi.
-- Exemplo (troque os nomes e tire os dois tracos do comeco de cada linha para rodar):
-- update public.gb_ratings set dish = 'Mil folhas de chocolate'
--   where restaurant_id = (select id from public.gb_restaurants where name = 'Mil Folhas De Chocolate');
-- update public.gb_restaurants set name = 'NOME REAL DO RESTAURANTE'
--   where name = 'Mil Folhas De Chocolate';
-- Depois de acertar o nome, o site ja junta as visitas pelo mesmo nome.

-- ========== 7. Bairros: ver o que sobrou misturado (item 16) ==========
-- Shopping, praça ou cidade no lugar de bairro: ajuste um por um, por exemplo:
-- update public.gb_restaurants set address = coalesce(address, city), city = 'Barra da Tijuca' where city = 'Barra Shopping';
select city, count(*) from public.gb_restaurants group by city order by city;