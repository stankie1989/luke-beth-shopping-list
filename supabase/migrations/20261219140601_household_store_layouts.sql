create table public.household_store_layouts (
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null references public.households(id) on delete cascade,
 name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
 name_key text generated always as (case when not archived then lower(name) end) stored,
 category_order text[] not null default '{}' check (cardinality(category_order) <= 500 and array_position(category_order, null) is null),
 revision integer not null default 1,
 archived boolean not null default false,
 unique (household_id, name_key)
);

alter table public.household_store_layouts enable row level security;
revoke all on public.household_store_layouts from public, anon, authenticated;
grant select on public.household_store_layouts to authenticated;
grant insert (id, household_id, name, category_order), update (name, category_order, archived)
 on public.household_store_layouts to authenticated;

create policy "Household members read store layouts" on public.household_store_layouts
 for select to authenticated using (public.is_household_member(household_id));
create policy "Household members add store layouts" on public.household_store_layouts
 for insert to authenticated with check (public.is_household_member(household_id));
create policy "Household members edit active store layouts" on public.household_store_layouts
 for update to authenticated using (not archived and public.is_household_member(household_id))
 with check (public.is_household_member(household_id));

create function public.advance_store_layout_revision() returns trigger
 language plpgsql set search_path = '' as $$
begin
 new.revision := old.revision + 1;
 return new;
end;
$$;
create trigger advance_store_layout_revision before update on public.household_store_layouts
 for each row execute function public.advance_store_layout_revision();

create function public.update_store_layout_category() returns trigger
 language plpgsql set search_path = '' as $$
begin
 if tg_op = 'DELETE' then
  update public.household_store_layouts set category_order = array_remove(category_order, old.name)
   where household_id = old.household_id and not archived and old.name = any(category_order);
 elsif old.name is distinct from new.name then
  update public.household_store_layouts set category_order = array_replace(category_order, old.name, new.name)
   where household_id = old.household_id and not archived and old.name = any(category_order);
 end if;
 return null;
end;
$$;
create trigger update_store_layout_category after update of name or delete on public.household_categories
 for each row execute function public.update_store_layout_category();

alter publication supabase_realtime add table public.household_store_layouts;
