alter table creators
  add column commissions_open boolean not null default false,
  add column commissions_from text not null default 'anyone' check (commissions_from in ('anyone', 'members')),
  add column commission_slots int not null default 3 check (commission_slots between 1 and 50);

-- What a creator offers to make.
create table offers (
  id text primary key,
  creator_id text not null references creators (id),
  title text not null,
  description text not null default '',
  price_pence int not null check (price_pence > 0),
  days int not null check (days between 1 and 60),
  changes int not null check (changes between 0 and 10),
  closed boolean not null default false,
  created_at timestamptz not null default now()
);
create index on offers (creator_id);

-- One piece of work, from the first request to the end.
create table orders (
  id text primary key,
  creator_id text not null references creators (id),
  user_id text not null references "user" (id),
  offer_id text references offers (id),
  title text not null,
  status text not null check (status in ('requested', 'quoted', 'paid', 'delivered', 'problem', 'done', 'cancelled', 'closed')),
  price_pence int not null check (price_pence > 0),
  days int not null check (days between 1 and 60),
  changes int not null check (changes between 0 and 10),
  changes_used int not null default 0,
  was_delivered boolean not null default false,
  proposal jsonb,   -- an offer to end early: who made it, how much goes back, and when
  settling jsonb,   -- an ending that has been decided but not finished, so a crash can't lose it
  refund_pence int not null default 0,
  reminded boolean not null default false,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  paid_at timestamptz,
  due_at timestamptz,
  review_by timestamptz,
  release_at timestamptz,
  released_at timestamptz
);
create index on orders (user_id, created_at desc);
create index on orders (creator_id, status);
create index on orders (status) where status in ('requested', 'quoted', 'paid', 'delivered');

create table order_events (
  id text primary key,
  order_id text not null references orders (id) on delete cascade,
  from_id text references "user" (id) on delete set null,
  kind text not null check (kind in ('brief', 'message', 'quote', 'delivery', 'changes', 'problem', 'note')),
  text text not null default '',
  created_at timestamptz not null default clock_timestamp()
);
create index on order_events (order_id, created_at);

-- Files sent inside a commission belong to the person who sent them.
alter table files alter column creator_id drop not null, add column user_id text references "user" (id), add column event_id text references order_events (id) on delete set null,
  add constraint files_owner check ((creator_id is null) <> (user_id is null));
create index on files (event_id);
create index on files (user_id);

alter table invoices drop constraint invoices_kind_check, add constraint invoices_kind_check check (kind in ('join', 'renewal', 'order')),
  add column order_id text references orders (id) on delete set null, add column refund_pence int not null default 0;
create unique index one_live_payment_per_order on invoices (order_id) where status in ('open', 'paid', 'disputed');
alter table invoice_lines alter column tier_id drop not null, alter column interval drop not null, alter column paid_until drop not null;

-- "held" is money paid for work that hasn't been approved yet.
alter table ledger_entries drop constraint ledger_entries_kind_check, add constraint ledger_entries_kind_check check (kind in ('charge', 'refund', 'payout', 'dispute', 'release')),
  drop constraint ledger_entries_account_check, add constraint ledger_entries_account_check check (account in ('cash', 'creator', 'processing', 'platform', 'vat', 'held'));
create index on ledger_entries (invoice_id);
alter table test_charges add column refunded_pence int not null default 0;

alter table reports drop constraint reports_target_type_check, add constraint reports_target_type_check check (target_type in ('post', 'comment', 'creator', 'message', 'order'));
