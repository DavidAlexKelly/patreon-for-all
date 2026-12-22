create table profiles (
  user_id text primary key references "user" (id),
  bio text not null default '',
  role text not null default 'fan' check (role in ('fan', 'admin')),
  suspended_at timestamptz,
  deleted_at timestamptz,
  billing_day int not null default 1 check (billing_day between 1 and 31),
  next_bill_on date,
  payment_method text not null default 'card' check (payment_method in ('card', 'wallet', 'debit')),
  notify jsonb not null default '{"newPosts":{"email":true,"site":true},"comments":{"email":false,"site":true},"messages":{"email":true,"site":true},"billing":{"email":true,"site":true}}'
);
create index on profiles (next_bill_on);

create table creators (
  id text primary key,
  slug text not null unique,
  user_id text not null unique references "user" (id),
  name text not null,
  tagline text not null,
  about text not null default '',
  category text not null,
  motif text not null default 'note',
  links jsonb not null default '[]',
  quarterly boolean not null default true,
  yearly boolean not null default true,
  yearly_discount int not null default 10 check (yearly_discount between 0 and 50),
  messages_from text not null default 'members' check (messages_from in ('members', 'anyone', 'nobody')),
  payouts_ready boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);

create table tiers (
  id text primary key,
  creator_id text not null references creators (id),
  name text not null,
  price_pence int not null check (price_pence between 100 and 50000),
  description text not null default '',
  benefits jsonb not null default '[]',
  archived boolean not null default false,
  position int not null
);
create index on tiers (creator_id, position);

create table collections (
  id text primary key,
  creator_id text not null references creators (id),
  name text not null,
  description text not null default ''
);
create index on collections (creator_id);

create table files (
  id text primary key,
  creator_id text not null references creators (id),
  key text not null unique,
  name text not null,
  size bigint not null check (size > 0),
  type text,
  upload_id text,
  status text not null default 'uploading' check (status in ('uploading', 'ready')),
  created_at timestamptz not null default now()
);
create index on files (creator_id);

create table posts (
  id text primary key,
  creator_id text not null references creators (id),
  title text not null,
  kind text not null check (kind in ('text', 'image', 'audio', 'video', 'file', 'link')),
  body jsonb not null,
  excerpt text not null,
  access text not null check (access in ('public', 'free', 'paid', 'tiers')),
  tier_ids text[] not null default '{}',
  status text not null check (status in ('draft', 'scheduled', 'published')),
  publish_at timestamptz not null,
  collection_id text references collections (id) on delete set null,
  comments text not null default 'members' check (comments in ('everyone', 'members', 'off')),
  file_id text references files (id) on delete set null,
  link_url text,
  announced boolean not null default false,
  taken_down boolean not null default false,
  created_at timestamptz not null default now(),
  check (access <> 'tiers' or cardinality(tier_ids) > 0)
);
create index on posts (creator_id, publish_at desc, id);
create index on posts (publish_at) where status = 'scheduled';
create unique index on posts (file_id);

create table comments (
  id text primary key,
  post_id text not null references posts (id) on delete cascade,
  parent_id text references comments (id) on delete cascade,
  user_id text references "user" (id) on delete set null,
  text text not null,
  created_at timestamptz not null default now()
);
create index on comments (post_id, created_at);
create table likes (post_id text references posts (id) on delete cascade, user_id text references "user" (id) on delete cascade, primary key (post_id, user_id));
create table follows (creator_id text references creators (id) on delete cascade, user_id text references "user" (id) on delete cascade, created_at timestamptz not null default now(), primary key (user_id, creator_id));
create index on follows (creator_id);

-- Money. Amounts are whole pence.
create table memberships (
  id text primary key,
  user_id text not null references "user" (id),
  creator_id text not null references creators (id),
  tier_id text not null references tiers (id),
  interval text not null check (interval in ('month', 'quarter', 'year')),
  price_pence int not null check (price_pence > 0),
  next jsonb,
  started_at timestamptz not null,
  paid_until timestamptz not null,
  reminded_at timestamptz,
  status text not null check (status in ('active', 'paused', 'ending', 'past_due', 'ended'))
);
create unique index one_membership_each on memberships (user_id, creator_id) where status <> 'ended';
create index on memberships (creator_id);

create table invoices (
  id text primary key,
  user_id text not null references "user" (id),
  kind text not null check (kind in ('join', 'renewal')),
  request_key text unique,
  period date not null,
  creator_id text references creators (id),
  net_pence int not null check (net_pence >= 0),
  vat_pence int not null check (vat_pence >= 0),
  method text not null,
  status text not null default 'open' check (status in ('open', 'paid', 'failed', 'refunded')),
  tries int not null default 0,
  next_try_at timestamptz,
  created_at timestamptz not null,
  settled_at timestamptz
);
create unique index one_renewal_per_period on invoices (user_id, period) where kind = 'renewal';
create unique index one_open_join on invoices (user_id, creator_id) where kind = 'join' and status = 'open';
create index on invoices (next_try_at) where status = 'open';
create index on invoices (user_id, created_at desc);

create table invoice_lines (
  id bigint generated always as identity primary key,
  invoice_id text not null references invoices (id) on delete cascade,
  creator_id text not null references creators (id),
  membership_id text,
  tier_id text not null references tiers (id),
  interval text not null,
  price_pence int not null,
  label text not null,
  pence int not null check (pence >= 0),
  paid_until timestamptz not null
);
create index on invoice_lines (invoice_id);
create index on invoice_lines (creator_id);

create table payment_attempts (
  key text primary key,
  invoice_id text not null references invoices (id),
  pence int not null,
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed')),
  reference text,
  created_at timestamptz not null
);
create index on payment_attempts (invoice_id);

create table ledger_entries (
  id bigint generated always as identity primary key,
  txn uuid not null,
  kind text not null check (kind in ('charge', 'refund', 'payout')),
  account text not null check (account in ('cash', 'creator', 'processing', 'platform', 'vat')),
  creator_id text references creators (id),
  invoice_id text references invoices (id),
  pence bigint not null,
  at timestamptz not null
);
create index on ledger_entries (creator_id, at);
create index on ledger_entries (txn);

-- Entries can only be added, and each transaction must add up to zero.
create function ledger_is_permanent() returns trigger language plpgsql as $$ begin raise exception 'ledger entries cannot be changed'; end $$;
create trigger ledger_no_change before update or delete on ledger_entries for each row execute function ledger_is_permanent();
create trigger ledger_no_truncate before truncate on ledger_entries for each statement execute function ledger_is_permanent();
create function ledger_balances() returns trigger language plpgsql as $$ begin
  if (select sum(pence) from ledger_entries where txn = new.txn) <> 0 then raise exception 'ledger transaction % does not balance', new.txn; end if;
  return null;
end $$;
create constraint trigger ledger_balanced after insert on ledger_entries deferrable initially deferred for each row execute function ledger_balances();

create table payouts (creator_id text references creators (id), month date, pence bigint not null check (pence > 0), paid_at timestamptz not null, primary key (creator_id, month));

-- The pretend payment company used in test mode.
create table test_charges (key text primary key, pence int not null, status text not null, refunded boolean not null default false);

-- The "C" order matches how the server sorts ids. Other orders depend on how the database was set up.
create table threads (id text primary key, user_a text collate "C" references "user" (id) on delete set null, user_b text collate "C" references "user" (id) on delete set null, created_at timestamptz not null default now(), check (user_a < user_b), unique (user_a, user_b));
create index on threads (user_b);
create table messages (id text primary key, thread_id text not null references threads (id) on delete cascade, from_id text references "user" (id) on delete set null, text text not null, created_at timestamptz not null default clock_timestamp());
create index on messages (thread_id, created_at);
create table thread_reads (thread_id text references threads (id) on delete cascade, user_id text references "user" (id) on delete cascade, read_at timestamptz not null, primary key (thread_id, user_id));
create table blocks (user_id text references "user" (id) on delete cascade, blocked_id text references "user" (id) on delete cascade, primary key (user_id, blocked_id));

create table notices (id text primary key, user_id text not null references "user" (id) on delete cascade, type text not null, text text not null, href text not null, read boolean not null default false, created_at timestamptz not null default now());
create index on notices (user_id, created_at desc);
create table emails (id bigint generated always as identity primary key, recipient text not null, subject text not null, body text not null, tries int not null default 0, next_try_at timestamptz not null default now(), sent_at timestamptz, created_at timestamptz not null default now());
create index on emails (next_try_at) where sent_at is null;

create table reports (
  id text primary key, target_type text not null check (target_type in ('post', 'comment', 'creator', 'message')), target_id text not null, target_label text not null, href text not null,
  reason text not null, detail text not null default '', user_id text references "user" (id) on delete set null, status text not null default 'open' check (status in ('open', 'dismissed', 'removed')), created_at timestamptz not null default now()
);
create index on reports (status, created_at desc);
create table audit_log (id bigint generated always as identity primary key, who text not null, user_id text, action text not null, created_at timestamptz not null default now());
create table settings (key text primary key, value jsonb not null);
insert into settings values ('renewals_paused', 'false');
create table invited_members (creator_id text references creators (id) on delete cascade, email text not null, name text not null, created_at timestamptz not null default now(), primary key (creator_id, email));
