-- Restrict legacy inventory/supplier tables (removed from app UI) to SELECT-only
-- for authenticated owners so direct PostgREST writes cannot bypass RPCs.
do $$
declare
  t text;
begin
  foreach t in array array[
    'inventory_products',
    'inventory_movements',
    'suppliers',
    'supplier_payments'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', t || '_owner_all', t);
      execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
      execute format(
        'create policy %I on public.%I for select to authenticated using (owner_id = auth.uid())',
        t || '_owner_select',
        t
      );
    end if;
  end loop;
end;
$$;
