-- What we keep about how people pay: Stripe's ids and a label such as "Visa ending 4242". Never card numbers.
alter table profiles add column stripe_customer text unique, add column stripe_method text, add column method_label text;
alter table creators add column stripe_account text unique;

-- What the payment company really charged for a bill. Empty means our estimate was used.
alter table invoices add column fee_pence int check (fee_pence >= 0);
alter table invoices drop constraint invoices_status_check, add constraint invoices_status_check check (status in ('open', 'paid', 'failed', 'refunded', 'disputed'));

-- present: the person was there, so their bank can ask them to approve it. saves_method: keep the card if it works.
alter table payment_attempts add column present boolean not null default false, add column saves_method boolean not null default false;
create unique index on payment_attempts (reference);

alter table ledger_entries drop constraint ledger_entries_kind_check, add constraint ledger_entries_kind_check check (kind in ('charge', 'refund', 'payout', 'dispute'));

-- A payout is saved before it's sent, so a crash can't lose it or send it twice.
alter table payouts add column status text not null default 'paid' check (status in ('sending', 'paid')), add column reference text, add column tries int not null default 0, alter column paid_at drop not null;

create table disputes (
  id text primary key,
  invoice_id text not null references invoices (id),
  pence int not null,
  fee_pence int not null,
  status text not null check (status in ('open', 'won', 'lost')),
  entries jsonb not null, -- what was posted, so a win can put it back exactly
  created_at timestamptz not null default now()
);
