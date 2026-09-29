-- Palios correction: keep IDs, measurements, balances and immutable events intact.
-- Hibiscus already exists separately. Pea Flower stays unchanged.
-- Owner confirmed the two London Dry entries represent the SAME two sealed bottles.
-- Apply catalog-consolidation.sql first. This correction sets current physical stock; it does not add a delivery.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','b6c79ca8-877c-4139-ba01-f2397c5bf73f',true);
do $$declare p public.products;begin
 select * into p from public.products where id='ce992d36-e7c2-40b0-a8fd-a051fe84df11' and organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e';
 if not found or p.name<>'Stampede Rye' then raise exception 'Expected Stampede record not found; no correction applied';end if;
 if p.brand='Eau Claire' then
  perform public.edit_catalog_product(p.id,to_jsonb(p)||jsonb_build_object('brand','Two Rivers'));
 elsif p.brand<>'Two Rivers' then raise exception 'Stampede brand changed; review first';end if;
end;$$;
reset role;
do $$
declare org constant uuid:='4b412951-0b15-4e1f-8e16-bab0197e225e';area constant uuid:='ec475b42-502b-4437-9219-6a1ddd16df97';
 target constant uuid:='47ee2f0d-917b-41c7-bb50-e98123d09a75';sources constant uuid[]:=array['cef8f175-c311-428a-9361-dd4c1896b3fa','44dc4552-7a69-41d8-a6ca-82e07da09802']::uuid[];
 source uuid;p public.products;b public.inventory_balances;alias_before jsonb;alias_after jsonb;before_products integer;before_measurements integer;before_measurement_rows jsonb;before_open_rows jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));
 if (select count(*) from public.product_redirects where source_id=any(sources) and target_id=target and organization_id=org)=2 then
  raise notice 'London Dry consolidation already applied; current counts are left unchanged';return;
 end if;
 if exists(select 1 from public.product_redirects where source_id=any(sources||array[target]) or target_id=any(sources)) then raise exception 'Unexpected existing consolidation link; review before correcting stock';end if;
 if not exists(select 1 from public.bar_areas where id=area and organization_id=org) then raise exception 'Expected Palios bar area is missing';end if;
 select count(*) into before_products from public.products where organization_id=org;
 select count(*),jsonb_agg(to_jsonb(m) order by m.id) into before_measurements,before_measurement_rows from public.measurements m where organization_id=org;
 select jsonb_agg(to_jsonb(o) order by o.id) into before_open_rows from public.open_bottles o where organization_id=org;
 select * into p from public.products where id=target and organization_id=org for update;
 if not found or p.name<>'Cockscomb London Dry Gin' or p.brand is distinct from 'Two Rivers' or p.category is distinct from 'Gin' or p.size_ml is distinct from 750 then raise exception 'Expected canonical Cockscomb London Dry product changed';end if;
 foreach source in array sources loop
  select * into p from public.products where id=source and organization_id=org for update;
  if not found or p.name<>'London Dry Gin' or p.brand is distinct from 'Two Rivers' or p.category is distinct from 'Gin' or (source=sources[1] and p.size_ml is distinct from 750) or (source=sources[2] and p.size_ml is not null) then raise exception 'Expected duplicate London Dry product changed: %',source;end if;
 end loop;
 if exists(select 1 from public.inventory_balances where product_id=any(sources||array[target]) and bar_area_id<>area) or exists(select 1 from public.open_bottles where product_id=any(sources||array[target]) and bar_area_id<>area) then raise exception 'These products now have records in another area; review before consolidation';end if;
 if exists(select 1 from public.open_bottles where product_id=any(sources) and status='open') or exists(select 1 from public.measurements where product_id=any(sources)) then raise exception 'A source product has acquired a measurement or open bottle; review before consolidation';end if;
 if exists(select 1 from public.inventory_count_tasks t join public.inventory_count_sessions s on s.id=t.session_id where t.product_id=any(sources) and s.status='active') or exists(select 1 from public.inventory_count_expectations where product_id=any(sources)) then raise exception 'A source product is part of a count; review before consolidation';end if;
 if (select count(*) from public.open_bottles where product_id=target and status='open')<>1 or (select count(*) from public.measurements where product_id=target)<>2 then raise exception 'Canonical product history changed; review before consolidation';end if;
 foreach source in array sources loop
  select * into b from public.inventory_balances where bar_area_id=area and product_id=source for update;
  if not found or b.sealed_bottles is distinct from 2 then raise exception 'Source sealed stock changed; expected exactly two bottles for %',source;end if;
 end loop;
 select * into b from public.inventory_balances where bar_area_id=area and product_id=target for update;
 if not found or b.sealed_bottles is not null then raise exception 'Canonical sealed stock changed; expected an uncounted balance';end if;
 execute 'set local role authenticated';
 foreach source in array sources loop
  select * into b from public.inventory_balances where bar_area_id=area and product_id=source;
  perform public.inventory_action(gen_random_uuid(),area,source,'count',jsonb_build_object('version',b.version,'quantity',0,'reason','Owner confirmed duplicate catalog entries represent the same two sealed bottles','notes','Current physical baseline consolidated into product '||target::text||'; historical records retained.'));
 end loop;
 select * into b from public.inventory_balances where bar_area_id=area and product_id=target;
 perform public.inventory_action(gen_random_uuid(),area,target,'count',jsonb_build_object('version',b.version,'quantity',2,'reason','Owner confirmed exactly two physical sealed London Dry bottles','notes','Sets two current bottles once. Duplicate source IDs: '||array_to_string(sources,', ')||'. This is not a delivery.'));
 execute 'reset role';
 select coalesce(jsonb_agg(to_jsonb(a) order by a.supplier,a.supplier_sku),'[]') into alias_before from public.supplier_product_matches a where product_id=any(sources);
 update public.supplier_product_matches set product_id=target where organization_id=org and product_id=any(sources);
 select coalesce(jsonb_agg(to_jsonb(a) order by a.supplier,a.supplier_sku),'[]') into alias_after from public.supplier_product_matches a where organization_id=org and product_id=target and exists(select 1 from jsonb_array_elements(alias_before) x where x->>'supplier'=a.supplier and x->>'supplier_sku'=a.supplier_sku);
 if jsonb_array_length(alias_before)>0 then insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value) values(org,auth.uid(),'supplier_product_matches',target,'consolidate_aliases',alias_before,alias_after);end if;
 foreach source in array sources loop insert into public.product_redirects(source_id,target_id,organization_id,reason,created_by) values(source,target,org,'Owner confirmed these London Dry records are the same 750 mL SKU and the same two sealed bottles; original historical records retained.',auth.uid());end loop;
 if (select count(*) from public.products where organization_id=org)<>before_products or (select count(*) from public.measurements where organization_id=org)<>before_measurements or (select jsonb_agg(to_jsonb(m) order by m.id) from public.measurements m where organization_id=org) is distinct from before_measurement_rows or (select jsonb_agg(to_jsonb(o) order by o.id) from public.open_bottles o where organization_id=org) is distinct from before_open_rows then raise exception 'Consolidation unexpectedly changed product count, measurements or open bottles';end if;
 if (select sealed_bottles from public.inventory_balances where bar_area_id=area and product_id=target)<>2 or exists(select 1 from public.inventory_balances where product_id=any(sources) and sealed_bottles is distinct from 0) then raise exception 'Consolidated current stock does not equal two sealed bottles';end if;
end $$;
commit;
select id,name,brand,size_ml from public.products where id in ('ce992d36-e7c2-40b0-a8fd-a051fe84df11','969f5717-0193-4862-a550-be641cec1ce8','a1ca7627-c7ad-410b-a0bc-967c9f3db794','47ee2f0d-917b-41c7-bb50-e98123d09a75');
