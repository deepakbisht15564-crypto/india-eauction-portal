create or replace function public.sync_auction_properties(p_listings jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing jsonb;
  synced_count integer := 0;
  listing_id text;
begin
  if jsonb_typeof(p_listings) is distinct from 'array' then
    raise exception 'Auction data must be a JSON array';
  end if;
  if jsonb_array_length(p_listings) > 5000 then
    raise exception 'Auction listing batch exceeds the maximum size';
  end if;

  update public.auction_properties set is_active = false;
  for listing in select value from jsonb_array_elements(p_listings)
  loop
    listing_id := listing ->> 'id';
    if listing_id is null or listing_id = '' then
      continue;
    end if;
    insert into public.auction_properties (
      id, property_name, location, state, bank, asset_type,
      auction_date, reserve_price, payload, is_active, updated_at
    ) values (
      listing_id,
      coalesce(listing ->> 'property', 'Auction property'),
      coalesce(listing ->> 'location', ''),
      coalesce(listing ->> 'state', ''),
      coalesce(listing ->> 'bank', ''),
      coalesce(listing ->> 'assetType', ''),
      coalesce(listing ->> 'auctionDate', ''),
      coalesce(listing ->> 'reservePrice', ''),
      listing,
      true,
      now()
    )
    on conflict (id) do update set
      property_name = excluded.property_name,
      location = excluded.location,
      state = excluded.state,
      bank = excluded.bank,
      asset_type = excluded.asset_type,
      auction_date = excluded.auction_date,
      reserve_price = excluded.reserve_price,
      payload = excluded.payload,
      is_active = true,
      updated_at = now();
    synced_count := synced_count + 1;
  end loop;
  if jsonb_array_length(p_listings) > 0 and synced_count = 0 then
    raise exception 'Auction listing batch contains no valid IDs';
  end if;
  return synced_count;
end;
$$;
