-- Company name spelling: แอนวา becomes อันวา. Every printed document reads company_profile.name.
-- The other two columns were filled with the same name by the 013 seed. Only the spelling is replaced. Safe to run again.
begin;

update public.company_profile
   set name = replace(name, 'แอนวา', 'อันวา')
 where name like '%แอนวา%';

update public.retention_guarantees
   set contractor_name = replace(contractor_name, 'แอนวา', 'อันวา')
 where contractor_name like '%แอนวา%';

update public.fleet_card_expenses
   set card_holder = replace(card_holder, 'แอนวา', 'อันวา')
 where card_holder like '%แอนวา%';

commit;
