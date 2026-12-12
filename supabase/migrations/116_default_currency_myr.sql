-- 116_default_currency_myr
--
-- Art Sport bills in Malaysian ringgit. New accounts default to MYR, and
-- accounts still on the template default (USD) move to MYR. Existing deal
-- rows keep their own currency.

alter table public.accounts alter column default_currency set default 'MYR';

update public.accounts set default_currency = 'MYR' where default_currency = 'USD';
