create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'user' check (role in ('user', 'owner')),
  created_at timestamptz not null default now()
);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (user_id) do update
  set email = excluded.email,
      full_name = excluded.full_name;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.create_profile_for_new_user();

create table if not exists public.auction_properties (
  id text primary key,
  property_name text not null,
  location text not null default '',
  state text not null default '',
  bank text not null default '',
  asset_type text not null default '',
  auction_date text not null default '',
  reserve_price text not null default '',
  search_text text generated always as (
    lower(concat_ws(' ', property_name, location, state, bank, asset_type))
  ) stored,
  payload jsonb not null,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists auction_properties_search_idx on public.auction_properties using gin (to_tsvector('simple', search_text));
create index if not exists auction_properties_active_idx on public.auction_properties (is_active);

create table if not exists public.subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  razorpay_subscription_id text not null unique,
  status text not null default 'created',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_cycle_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_user_status_idx on public.subscriptions (user_id, status, current_period_end desc);

create table if not exists public.free_search_usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  searches_used integer not null default 0 check (searches_used >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.property_accesses (
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id text not null references public.auction_properties(id) on delete cascade,
  period_start date not null,
  accessed_at timestamptz not null default now(),
  primary key (user_id, property_id, period_start)
);
create index if not exists property_accesses_usage_idx on public.property_accesses (user_id, period_start);

alter table public.profiles enable row level security;
alter table public.auction_properties enable row level security;
alter table public.subscriptions enable row level security;
alter table public.free_search_usage enable row level security;
alter table public.property_accesses enable row level security;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can read their own subscription" on public.subscriptions;
create policy "Users can read their own subscription"
  on public.subscriptions for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can read their own free search usage" on public.free_search_usage;
create policy "Users can read their own free search usage"
  on public.free_search_usage for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can read their own property unlocks" on public.property_accesses;
create policy "Users can read their own property unlocks"
  on public.property_accesses for select to authenticated
  using (auth.uid() = user_id);

revoke insert, update, delete on public.profiles from anon, authenticated;
revoke all on public.auction_properties from anon, authenticated;
revoke insert, update, delete on public.subscriptions from anon, authenticated;
revoke insert, update, delete on public.free_search_usage from anon, authenticated;
revoke insert, update, delete on public.property_accesses from anon, authenticated;
grant all on public.profiles, public.auction_properties, public.subscriptions,
  public.free_search_usage, public.property_accesses to service_role;

create or replace function public.consume_free_search(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  used_count integer;
begin
  insert into public.free_search_usage (user_id, searches_used)
  values (p_user_id, 1)
  on conflict (user_id) do update
    set searches_used = least(public.free_search_usage.searches_used + 1, 3),
        updated_at = now()
  returning searches_used into used_count;
  return used_count;
end;
$$;

create or replace function public.consume_property_access(
  p_user_id uuid,
  p_property_id text,
  p_period_start date
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  access_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_period_start::text, 0));
  if exists (
    select 1 from public.property_accesses
    where user_id = p_user_id
      and property_id = p_property_id
      and period_start = p_period_start
  ) then
    return true;
  end if;

  select count(*) into access_count
  from public.property_accesses
  where user_id = p_user_id and period_start = p_period_start;
  if access_count >= 200 then
    return false;
  end if;

  insert into public.property_accesses (user_id, property_id, period_start)
  values (p_user_id, p_property_id, p_period_start);
  return true;
end;
$$;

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
  if jsonb_typeof(p_listings) <> 'array' or jsonb_array_length(p_listings) = 0 then
    raise exception 'Refusing to replace auction data with an empty listing set';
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
  if synced_count = 0 then
    raise exception 'Auction listing batch contains no valid IDs';
  end if;
  return synced_count;
end;
$$;

revoke all on function public.consume_free_search(uuid) from public, anon, authenticated;
revoke all on function public.consume_property_access(uuid, text, date) from public, anon, authenticated;
revoke all on function public.sync_auction_properties(jsonb) from public, anon, authenticated;
grant execute on function public.consume_free_search(uuid) to service_role;
grant execute on function public.consume_property_access(uuid, text, date) to service_role;
grant execute on function public.sync_auction_properties(jsonb) to service_role;
