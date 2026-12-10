-- The storage keeper's run log (WP-4.8, DOQ-77).
--
-- keeper/ extends the TTL of every contract and passkey wallet Doqtri
-- depends on. .github/workflows/keeper.yml runs it daily and on demand; each
-- run POSTs its record to /api/ops/keeper (bearer KEEPER_APP_TOKEN), which
-- stores it here. /admin/ops reads the latest runs to say when the keeper
-- last ran, how close the nearest entry is to archiving, and what it could
-- not extend. Before a run, GET /api/ops/keeper answers keeper_spent_24h()
-- so a rerun stays inside KEEPER_DAILY_CAP_XLM.
--
--   keeper_runs  one row per run: what was checked and extended, per contract
--                and wallet type (by_role), the fewest ledgers left after the
--                run, the fees and cap (stroops), the alerts, failures and
--                transactions, and a link to the workflow run. Ledger keys,
--                labels, contract ids, hashes and public keys only: all of it
--                is public on the ledger. Never a secret.
--
-- Who can do what: nothing for anon and authenticated. The service role
-- (the app's routes) reads and inserts; rows are never updated or deleted
-- by the app. keeper_spent_24h() is the service role's only.

create table public.keeper_runs (
  id                     uuid primary key default gen_random_uuid(),
  network                text not null check (network in ('testnet', 'mainnet')),
  command                text not null check (command in ('inspect', 'extend', 'restore')),
  dry_run                boolean not null,
  trigger                text not null check (trigger ~ '^[a-z_-]{1,32}$'),
  -- ok: exit 0 · alert: exit 4, entries near expiry left unextended ·
  -- archived: exit 3 · failed: exit 1 or 2, or an error.
  status                 text not null check (status in ('ok', 'alert', 'archived', 'failed')),
  exit_code              integer not null check (exit_code between 0 and 255),
  started_at             timestamptz not null,
  finished_at            timestamptz not null check (finished_at >= started_at),
  latest_ledger          integer check (latest_ledger > 0),
  inspected              integer not null default 0 check (inspected >= 0),
  extended               integer not null default 0 check (extended >= 0),
  planned                integer not null default 0 check (planned >= 0),
  failed                 integer not null default 0 check (failed >= 0),
  alert_count            integer not null default 0 check (alert_count >= 0),
  min_ledgers_left_after integer check (min_ledgers_left_after >= 0),
  -- Dry runs: the simulated resource fee. Real runs: the fees bid.
  fee_stroops            bigint not null default 0 check (fee_stroops >= 0),
  cap_stroops            bigint check (cap_stroops >= 0),
  wallets_found          integer check (wallets_found >= 0),
  wallet_candidates      integer check (wallet_candidates >= 0),
  by_role                jsonb not null default '{}' check (jsonb_typeof(by_role) = 'object'),
  alerts                 jsonb not null default '[]' check (jsonb_typeof(alerts) = 'array'),
  failures               jsonb not null default '[]' check (jsonb_typeof(failures) = 'array'),
  transactions           jsonb not null default '[]' check (jsonb_typeof(transactions) = 'array'),
  nearest                jsonb not null default '[]' check (jsonb_typeof(nearest) = 'array'),
  operator               text check (operator ~ '^G[A-Z2-7]{55}$'),
  run_url                text check (run_url ~ '^https://' and length(run_url) <= 300),
  error                  text check (length(error) <= 500),
  created_at             timestamptz not null default now()
);

create index keeper_runs_network_finished_idx on public.keeper_runs (network, finished_at desc);

alter table public.keeper_runs enable row level security;

revoke all on table public.keeper_runs from public, anon, authenticated, service_role;
grant select, insert on table public.keeper_runs to service_role;

-- What the keeper bid in fees on `p_network` in the 24 hours before now:
-- real runs only (a dry run pays nothing). Each run's own cap already holds;
-- this lets the next run also stay inside a daily cap across reruns.
create or replace function public.keeper_spent_24h(p_network text)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(fee_stroops), 0)::bigint
    from public.keeper_runs
   where network = p_network
     and not dry_run
     and finished_at > now() - interval '24 hours';
$$;

revoke all on function public.keeper_spent_24h(text) from public, anon, authenticated;
grant execute on function public.keeper_spent_24h(text) to service_role;
