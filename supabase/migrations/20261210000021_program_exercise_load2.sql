-- 2e charge sur un exercice de programme (deux personnes entraînées en même temps)
alter table public.program_exercises add column if not exists load2_kg numeric(6,2) check (load2_kg is null or (load2_kg >= 0 and load2_kg <= 1000));
notify pgrst, 'reload schema';
