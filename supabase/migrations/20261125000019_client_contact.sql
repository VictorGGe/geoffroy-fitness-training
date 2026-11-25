-- Coordonnées du client gardées sur sa fiche (pré-remplies dans les devis)
alter table public.clients
  add column if not exists email text check (email is null or char_length(email) <= 160),
  add column if not exists phone text check (phone is null or char_length(phone) <= 40),
  add column if not exists address text check (address is null or char_length(address) <= 300);

-- Reprise des coordonnées déjà notées sur les devis
update public.clients c
set email = coalesce(c.email, q.client_email),
    phone = coalesce(c.phone, q.client_phone),
    address = coalesce(c.address, q.client_address)
from (
  select distinct on (client_id) client_id, client_email, client_phone, client_address
  from public.quotes
  where coalesce(client_email, client_phone, client_address) is not null
  order by client_id, updated_at desc
) q
where q.client_id = c.id;

notify pgrst, 'reload schema';
