-- Auto-verify from GitHub (WP-4.8, DOQ-76).
--
-- A GitHub webhook tells Doqtri when a pull request linked to a mindmap node
-- (node_links) is merged, and when its head commit's checks finish. The node
-- then moves to Built (merged) or Verified (merged, every check green).
-- Three tables back that:
--
--   github_repo_connections   a repository connected to a workspace, so its
--                             webhook deliveries are accepted. A repo webhook
--                             is verified with a secret derived on the server
--                             from GITHUB_WEBHOOK_SEED and the connection id
--                             (nothing secret is stored here); a GitHub App
--                             uses GITHUB_APP_WEBHOOK_SECRET.
--   github_webhook_deliveries every delivery Doqtri accepted, keyed by
--                             X-GitHub-Delivery, so each is processed once
--                             (a replay is answered without doing anything),
--                             and the "recent deliveries" log.
--   github_pending_anchors    a status move the webhook could not sign on its
--                             own: the note's workspace hasn't made the
--                             Doqtri bot an on-chain editor (or the note is
--                             in no on-chain workspace). The owner confirms
--                             them in the ship panel with one signature.
--
-- Nothing here is evidence. Statuses are on the ledger; the bot's writes are
-- signed by its own address, which the audit page names.
--
-- Writes are the service role's only: the webhook route and the connection
-- and pending routes, after their checks. Members of the workspace (viewer
-- and up) read all three for their workspace's notes and repos.
--
-- Not applied to the hosted project by this change; apply before deploying.

create table public.github_repo_connections (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  -- owner/name, lower case, as GitHub's repository.full_name compares.
  repo         text not null check (repo ~ '^[a-z0-9_.-]+/[a-z0-9_.-]+$'),
  mode         text not null default 'webhook' check (mode in ('webhook', 'app')),
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz
);

create unique index github_repo_connections_live_idx
  on public.github_repo_connections (workspace_id, repo) where revoked_at is null;
create index github_repo_connections_repo_idx
  on public.github_repo_connections (repo) where revoked_at is null;

create table public.github_webhook_deliveries (
  -- X-GitHub-Delivery: a GUID per delivery, the same on GitHub's redelivery
  -- of it, which is what makes a replay a no-op.
  delivery_id   text primary key check (delivery_id ~ '^[A-Za-z0-9-]{8,64}$'),
  connection_id uuid references public.github_repo_connections(id) on delete set null,
  repo          text,
  event         text not null,
  action        text,
  received_at   timestamptz not null default now(),
  -- processing until the route finishes; then what came of it.
  status        text not null default 'processing'
                check (status in ('processing', 'applied', 'queued', 'no-change', 'ignored', 'error')),
  detail        text,
  -- The node moves made or queued: [{doc, node, status, tx?}].
  outcome       jsonb not null default '[]'::jsonb
);

create index github_webhook_deliveries_connection_idx
  on public.github_webhook_deliveries (connection_id, received_at desc);

create table public.github_pending_anchors (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references public.documents(id) on delete cascade,
  node_id       text not null check (length(node_id) between 1 and 64),
  target_status text not null check (target_status in ('Built', 'Verified')),
  -- What the node's on-chain record will point at: the PR, or its merge commit.
  artifact_ref  text not null check (length(artifact_ref) between 1 and 512),
  -- What GitHub said: pr number and url, merged, head sha, ci state, check url.
  evidence      jsonb not null default '{}'::jsonb,
  delivery_id   text references public.github_webhook_deliveries(delivery_id) on delete set null,
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz,
  resolved_tx   text check (resolved_tx is null or resolved_tx ~ '^[0-9a-f]{64}$')
);

-- One open move per node and status: a second delivery refreshes it.
create unique index github_pending_anchors_open_idx
  on public.github_pending_anchors (document_id, node_id, target_status) where resolved_at is null;

alter table public.github_repo_connections enable row level security;
alter table public.github_webhook_deliveries enable row level security;
alter table public.github_pending_anchors enable row level security;

revoke all on public.github_repo_connections from anon, authenticated;
revoke all on public.github_webhook_deliveries from anon, authenticated;
revoke all on public.github_pending_anchors from anon, authenticated;
grant select on public.github_repo_connections to authenticated;
grant select on public.github_webhook_deliveries to authenticated;
grant select on public.github_pending_anchors to authenticated;

create policy "github connections - select as viewer" on public.github_repo_connections
  for select to authenticated
  using (public.is_workspace_member(workspace_id, 'viewer'));

create policy "github deliveries - select as viewer" on public.github_webhook_deliveries
  for select to authenticated
  using (exists (
    select 1 from public.github_repo_connections c
     where c.id = connection_id
       and public.is_workspace_member(c.workspace_id, 'viewer')
  ));

create policy "github pending anchors - select as viewer" on public.github_pending_anchors
  for select to authenticated
  using (exists (
    select 1 from public.documents d
     where d.id = document_id
       and public.is_workspace_member(d.workspace_id, 'viewer')
  ));
