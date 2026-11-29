-- Additive rollout. The 2.0.5 tables and triggers stay in place for old clients.
create schema if not exists shopping_sync_private;
revoke all on schema shopping_sync_private from public, anon, authenticated;

create table public.shopping_list_sync_state (
 list_id uuid primary key references public.shopping_lists(id) on delete cascade,
 household_id uuid not null references public.households(id) on delete cascade,
 revision bigint not null default 0,
 content_version bigint not null default 0,
 visibility_epoch bigint not null default 0
);
alter table public.shopping_list_sync_state enable row level security;
revoke all on public.shopping_list_sync_state from public, anon, authenticated;
grant select on public.shopping_list_sync_state to authenticated;
create policy "Members can read accessible sync revisions" on public.shopping_list_sync_state
 for select to authenticated using (
  exists (select 1 from public.shopping_lists l where l.id=list_id
   and l.household_id=shopping_list_sync_state.household_id
   and (select public.is_household_member(l.household_id)))
 );
create index shopping_list_sync_state_household_idx on public.shopping_list_sync_state(household_id);
alter publication supabase_realtime add table public.shopping_list_sync_state;
alter publication supabase_realtime add table public.household_item_category_rules, public.household_members;

create table shopping_sync_private.receipts (
 actor_id uuid not null references auth.users(id) on delete cascade,
 operation_id uuid not null,
 list_id uuid not null references public.shopping_lists(id) on delete cascade,
 payload jsonb not null,
 outcome text not null,
 primary key(actor_id,operation_id)
);
create index shopping_receipts_list_idx on shopping_sync_private.receipts(list_id);
alter table shopping_sync_private.receipts enable row level security;

create table shopping_sync_private.shares (
 id uuid primary key,
 list_id uuid not null references public.shopping_lists(id) on delete cascade,
 visibility_epoch bigint not null,
 list_version bigint not null,
 sender_id uuid not null references auth.users(id) on delete cascade,
 recipient_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 approved_at timestamptz,
 dismissed_at timestamptz,
 check (sender_id <> recipient_id)
);
create index shopping_shares_list_idx on shopping_sync_private.shares(list_id,visibility_epoch,created_at desc,id desc);
create index shopping_shares_sender_idx on shopping_sync_private.shares(sender_id);
create index shopping_shares_recipient_idx on shopping_sync_private.shares(recipient_id);
alter table shopping_sync_private.shares enable row level security;

create function shopping_sync_private.bump(p_household uuid,p_list uuid,p_content integer,p_epoch integer)
returns void language sql security definer set search_path = '' as $$
 insert into public.shopping_list_sync_state(list_id,household_id,revision,content_version,visibility_epoch)
 select id,household_id,1,p_content,p_epoch from public.shopping_lists
 where id=p_list and household_id=p_household
 on conflict(list_id) do update set
 revision=public.shopping_list_sync_state.revision+1,
 content_version=public.shopping_list_sync_state.content_version+p_content,
 visibility_epoch=public.shopping_list_sync_state.visibility_epoch+p_epoch;
$$;

create function shopping_sync_private.track_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if tg_table_name='shopping_lists' then
  if new.household_id<>old.household_id or new.owner_id<>old.owner_id then
   raise exception 'A shopping list cannot change ownership or household' using errcode='22023';
  end if;
  if new.is_shared is distinct from old.is_shared or new.name is distinct from old.name then
   perform shopping_sync_private.bump(new.household_id,new.id,
    1,(new.is_shared is distinct from old.is_shared)::integer);
  end if;
 elsif tg_op='DELETE' then
  perform shopping_sync_private.bump(old.household_id,old.list_id,1,0);
 else
  if tg_op='UPDATE' then
   if (new.id,new.household_id,new.list_id,new.created_by) is distinct from
      (old.id,old.household_id,old.list_id,old.created_by) then
    raise exception 'A shopping item cannot change identity or list' using errcode='22023';
   end if;
   if (new.name,new.quantity,new.category,new.is_bought) is not distinct from
      (old.name,old.quantity,old.category,old.is_bought) then
    return null;
   end if;
  end if;
  perform shopping_sync_private.bump(new.household_id,new.list_id,1,0);
 end if;
 return null;
end;
$$;

create trigger shopping_sync_track_items after insert or update or delete on public.shopping_items
 for each row execute function shopping_sync_private.track_change();
create trigger shopping_sync_track_list after update on public.shopping_lists
 for each row execute function shopping_sync_private.track_change();

create function shopping_sync_private.visible(l public.shopping_lists,p_actor uuid)
returns boolean language sql stable set search_path = '' as $$
 select p_actor is not null and p_actor=auth.uid()
   and exists(select 1 from public.household_members m where m.household_id=l.household_id and m.user_id=p_actor)
   and (l.is_shared or l.owner_id=p_actor);
$$;

create function public.shopping_sync_snapshot(p_actor uuid,p_household uuid,p_list uuid,p_operations uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'revision',coalesce(v.revision,0)::text,'version',coalesce(v.content_version,0)::text,
  'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id)
   from public.shopping_items i where i.list_id=l.id and i.household_id=l.household_id),'[]'),
  'activity',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id desc)
   from (select * from public.activity_events
    where list_id=l.id and household_id=l.household_id order by created_at desc,id desc limit 12) a),'[]'),
  'share',case when l.is_shared then (
   select jsonb_build_object('id',s.id,'list_id',s.list_id,'household_id',l.household_id,
    'sender_id',s.sender_id,'recipient_id',s.recipient_id,'list_version',s.list_version::text,
    'approved_at',s.approved_at,'dismissed_at',case when s.recipient_id=p_actor then s.dismissed_at end)
   from shopping_sync_private.shares s
   where s.list_id=l.id and s.visibility_epoch=coalesce(v.visibility_epoch,0)
    and p_actor in (s.sender_id,s.recipient_id)
   order by s.created_at desc,s.id desc limit 1) end,
  'confirmed',coalesce((select jsonb_agg(r.operation_id) from shopping_sync_private.receipts r
   where r.actor_id=p_actor and r.list_id=l.id and r.operation_id=any(p_operations)),'[]'),
  'conflicts',coalesce((select jsonb_object_agg(r.operation_id,r.outcome) from shopping_sync_private.receipts r
   where r.actor_id=p_actor and r.list_id=l.id and r.operation_id=any(p_operations) and r.outcome<>'applied'),'{}')
 )
 from public.shopping_lists l left join public.shopping_list_sync_state v on v.list_id=l.id
 where l.id=p_list and l.household_id=p_household and shopping_sync_private.visible(l,p_actor);
$$;

create function public.shopping_sync_apply(
 p_actor uuid,p_household uuid,p_list uuid,p_operation uuid,p_kind text,p_item uuid,p_patch jsonb
) returns text language plpgsql security definer set search_path = '' as $$
declare
 l public.shopping_lists;
 previous shopping_sync_private.receipts;
 operation jsonb:=jsonb_build_array(p_kind,p_item,p_patch);
 item public.shopping_items;
 share shopping_sync_private.shares;
 selected_share uuid;
 result text:='applied';
 item_name text;
 item_category text;
 item_quantity integer;
 item_bought boolean;
 current_version bigint;
 current_epoch bigint;
begin
 -- Lock the operation before reading its receipt and serialize new operations within each list.
 if p_actor is null or p_actor is distinct from auth.uid() or p_operation is null then
  raise exception 'Shopping session changed' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('shopping-op:'||p_actor||':'||p_operation,0));
 perform pg_advisory_xact_lock(hashtextextended('shopping-list:'||p_list,0));
 select * into l from public.shopping_lists where id=p_list and household_id=p_household for share;
 if not found or not shopping_sync_private.visible(l,p_actor) then
  raise exception 'Shopping list access has changed' using errcode='42501';
 end if;
 select * into previous from shopping_sync_private.receipts where actor_id=p_actor and operation_id=p_operation;
 if found then
  if previous.list_id<>p_list or previous.payload is distinct from operation then
   raise exception 'Operation identifier was reused' using errcode='22023';
  end if;
  return previous.outcome;
 end if;
 if jsonb_typeof(p_patch) is distinct from 'object' then
  raise exception 'Invalid shopping change' using errcode='22023';
 end if;

 if p_kind in ('add','patch','delete','clear') and p_item is not null then
  select * into item from public.shopping_items
   where id=p_item and list_id=p_list and household_id=p_household for update;
  if p_kind='add' then
   item_name:=trim(p_patch->>'name');
   item_category:=p_patch->>'category';
   item_quantity:=coalesce((p_patch->>'quantity')::integer,1);
   if item_name is null or length(item_name) not between 1 and 80 or
      item_quantity not between 1 and 99 or length(item_category)>80 then
    raise exception 'Invalid shopping item' using errcode='22023';
   end if;
   if item.id is not null or exists(select 1 from public.shopping_items i where i.list_id=p_list
    and lower(regexp_replace(trim(i.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(item_name,'[[:space:]]+',' ','g'))) then
    result:='duplicate';
   else
    insert into public.shopping_items(id,household_id,list_id,name,quantity,category,created_by,updated_by)
     values(p_item,p_household,p_list,item_name,item_quantity,item_category,p_actor,p_actor);
   end if;
  elsif item.id is null then
   if p_kind='patch' then result:='removed'; end if;
  elsif p_kind in ('delete','clear') then
   if p_kind='delete' or item.is_bought then
    delete from public.shopping_items where id=item.id;
   end if;
  else
   if (p_patch - array['name','quantity','quantity_delta','category','is_bought','remember']) <> '{}'::jsonb then
    raise exception 'Invalid shopping fields' using errcode='22023';
   end if;
   item_name:=case when p_patch?'name' then trim(p_patch->>'name') else item.name end;
   item_category:=case when p_patch?'category' then p_patch->>'category' else item.category end;
   item_quantity:=case when p_patch?'quantity_delta' then greatest(1,least(99,item.quantity+(p_patch->>'quantity_delta')::integer))
    else coalesce((p_patch->>'quantity')::integer,item.quantity) end;
   item_bought:=coalesce((p_patch->>'is_bought')::boolean,item.is_bought);
   if item_name is null or length(item_name) not between 1 and 80 or
      item_quantity not between 1 and 99 or length(item_category)>80 then
    raise exception 'Invalid shopping item' using errcode='22023';
   end if;
   if item_name<>item.name and exists(select 1 from public.shopping_items i where i.list_id=p_list and i.id<>item.id
    and lower(regexp_replace(trim(i.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(item_name,'[[:space:]]+',' ','g'))) then
    result:='duplicate';
   else
    update public.shopping_items set name=item_name,category=item_category,quantity=item_quantity,
      is_bought=item_bought,updated_by=p_actor,updated_at=now() where id=item.id
      and (name,category,quantity,is_bought) is distinct from (item_name,item_category,item_quantity,item_bought);
    -- A private item name must never enter the household-wide learning table.
    if l.is_shared and p_patch?'category' and item_category is not null and p_patch->'remember'='true'::jsonb then
     insert into public.household_item_category_rules(household_id,normalized_item_name,category,updated_by)
      values(p_household,lower(regexp_replace(trim(item_name),'[[:space:]]+',' ','g')),item_category,p_actor)
      on conflict(household_id,normalized_item_name) do update set
       category=excluded.category,updated_by=excluded.updated_by,updated_at=now();
    end if;
   end if;
  end if;
 elsif p_kind in ('share','approve','dismiss') then
  if not l.is_shared then
   if p_kind='dismiss' then result:='share_changed';
   else raise exception 'Private lists cannot be shared or approved' using errcode='42501';
   end if;
  else
   -- Hold the revision row so a concurrent legacy item write cannot invalidate the
   -- version between checking it and recording a share or approval.
   insert into public.shopping_list_sync_state(list_id,household_id) values (p_list,p_household)
    on conflict(list_id) do nothing;
   select content_version,visibility_epoch into current_version,current_epoch
    from public.shopping_list_sync_state where list_id=p_list for update;
   if p_kind='share' then
    if (p_patch->>'version')::bigint is distinct from current_version then
     result:='share_changed';
    elsif (p_patch->>'recipient')::uuid is distinct from p_actor and exists(
     select 1 from public.household_members where household_id=p_household and user_id=(p_patch->>'recipient')::uuid
    ) then
     insert into shopping_sync_private.shares(id,list_id,visibility_epoch,list_version,sender_id,recipient_id)
      values(p_operation,p_list,current_epoch,current_version,p_actor,(p_patch->>'recipient')::uuid);
    else
     raise exception 'Select another member of this household' using errcode='42501';
    end if;
   else
    select * into share from shopping_sync_private.shares
     where id=(p_patch->>'share')::uuid and list_id=p_list and visibility_epoch=current_epoch and recipient_id=p_actor;
    if not found then
     if p_kind='dismiss' then result:='share_changed';
     else raise exception 'Only the intended recipient can approve a share' using errcode='42501';
     end if;
    elsif p_kind='dismiss' then
     update shopping_sync_private.shares set dismissed_at=now() where id=share.id and dismissed_at is null;
    else
     select id into selected_share from shopping_sync_private.shares
      where list_id=p_list and visibility_epoch=current_epoch and p_actor in (sender_id,recipient_id)
      order by created_at desc,id desc limit 1;
     if share.list_version<>current_version or selected_share<>share.id then result:='share_changed';
     else update shopping_sync_private.shares set approved_at=now() where id=share.id and approved_at is null;
     end if;
    end if;
   end if;
   if result='applied' then perform shopping_sync_private.bump(p_household,p_list,0,0); end if;
  end if;
 else
  raise exception 'Unsupported shopping change' using errcode='22023';
 end if;
 insert into shopping_sync_private.receipts(actor_id,operation_id,list_id,payload,outcome)
  values(p_actor,p_operation,p_list,operation,result);
 return result;
end;
$$;

revoke all on all functions in schema shopping_sync_private from public,anon,authenticated;
revoke all on function public.shopping_sync_snapshot(uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
revoke all on function public.shopping_sync_apply(uuid,uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.shopping_sync_snapshot(uuid,uuid,uuid,uuid[]) to authenticated;
grant execute on function public.shopping_sync_apply(uuid,uuid,uuid,uuid,text,uuid,jsonb) to authenticated;

-- These trigger functions are never used as public RPCs.
revoke execute on function public.bump_shopping_list_version() from public,anon,authenticated;
revoke execute on function public.initialize_default_shopping_list() from public,anon,authenticated;
revoke execute on function public.initialize_shopping_list_state() from public,anon,authenticated;

-- Category definitions are household settings. Rename/delete all dependent values atomically.
create function public.shopping_manage_category(p_actor uuid,p_household uuid,p_old text,p_new text)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if p_actor is null or p_actor is distinct from auth.uid() or not exists(
  select 1 from public.household_members where household_id=p_household and user_id=p_actor
 ) then raise exception 'Shopping household access has changed' using errcode='42501'; end if;
 if p_new is not null and length(trim(p_new)) not between 1 and 40 then
  raise exception 'Invalid category' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('shopping-categories:'||p_household,0));
 if p_new is null then
  delete from public.household_categories where household_id=p_household and name=p_old;
 else
  if exists(select 1 from public.household_categories where household_id=p_household and lower(name)=lower(trim(p_new)) and name<>p_old) then
   raise exception 'That category already exists' using errcode='23505';
  end if;
  update public.household_categories set name=trim(p_new) where household_id=p_household and name=p_old;
 end if;
 if not found then raise exception 'That custom category no longer exists' using errcode='22023'; end if;
 if p_new is null then
  delete from public.household_item_category_rules where household_id=p_household and category=p_old;
 else
  update public.household_item_category_rules set category=trim(p_new),updated_by=p_actor,updated_at=now()
   where household_id=p_household and category=p_old;
 end if;
 update public.shopping_items i set category=coalesce(trim(p_new),'Other'),updated_by=p_actor,updated_at=now()
  where i.household_id=p_household and i.category=p_old and exists (
   select 1 from public.shopping_lists l where l.id=i.list_id
    and l.household_id=p_household and (l.is_shared or l.owner_id=p_actor)
  );
end;
$$;
revoke all on function public.shopping_manage_category(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.shopping_manage_category(uuid,uuid,text,text) to authenticated;

CREATE OR REPLACE FUNCTION public.log_shopping_item_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
v_actor uuid;
v_type text;
v_name text;
v_details jsonb := '{}'::jsonb;
begin
if tg_op = 'DELETE' then
-- A parent-list cascade already removes its history.
if not exists(select 1 from public.shopping_lists where id=old.list_id) then return old; end if;
v_actor := auth.uid();
v_type := 'removed';
v_name := old.name;

insert into public.activity_events
(household_id, list_id, actor_id, event_type, item_name)
values
(old.household_id, old.list_id,
coalesce(v_actor, old.updated_by), v_type, v_name);

return old;

elsif tg_op = 'INSERT' then
v_actor := new.created_by;
v_type := 'added';
v_name := new.name;
v_details := jsonb_build_object('quantity', new.quantity);

else
v_actor := new.updated_by;
v_name := new.name;

if old.is_bought is distinct from new.is_bought then
v_type := case when new.is_bought then 'bought' else 'unbought' end;
else
v_type := 'updated';
end if;

v_details := jsonb_build_object(
'quantity', new.quantity,
'old_name', old.name,
'new_name', new.name,
'old_quantity', old.quantity,
'new_quantity', new.quantity
);
end if;

insert into public.activity_events
(household_id, list_id, actor_id, event_type, item_name, details)
values
(new.household_id, new.list_id, v_actor, v_type, v_name, v_details);

return new;
end;
$function$;
revoke execute on function public.log_shopping_item_change() from public,anon,authenticated;
