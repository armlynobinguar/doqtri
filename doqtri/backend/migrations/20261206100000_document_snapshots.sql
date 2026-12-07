-- The text of each anchored version (WP-4.8, DOQ-74).
--
-- The registry keeps only a note's latest content hash, and Horizon keeps
-- every version's hash, but the text itself is never on-chain. Without it the
-- plan vs shipped diff (/d/<docId>/diff, DOQ-73) can only compare node ids
-- for past versions, not headings. This table keeps the markdown of each
-- anchored version so the diff can compare headings for every version.
--
-- A snapshot is never trusted because Doqtri stored it. Every reader hashes
-- it and compares the hash with the one the ledger holds for that version
-- (lib/snapshots): a match is "verified against chain", anything else is a
-- mismatch and is never used. So the table is a cache of text the chain
-- already vouches for, not evidence of its own.
--
--   document_id, version   the key: one snapshot per anchored version.
--   content_hash           SHA-256 (hex) of the markdown's UTF-8 bytes, the
--                          hash `anchor` writes. A check constraint makes the
--                          row agree with itself; whether it agrees with the
--                          chain is checked on every read.
--   markdown               the version's text, byte for byte as anchored.
--   source                 'anchor': captured by the app right after the
--                          version was anchored (the server hashes the stored
--                          note and compares it with the ledger's latest hash
--                          before saving). 'backfill': a past version's .md
--                          the owner uploaded, saved only when its hash is the
--                          hash Horizon holds for that version.
--   created_by             who stored it.
--
-- Rows are write-once: no update policy and no update grant, so a version's
-- text can't be swapped after the fact. They go when the note goes (cascade).
--
-- Who may read what follows the public audit page (DOQ-72's privacy rule,
-- lib/audit/public-headings.ts):
--   - members of the note's workspace (viewer and up) read its snapshots,
--     as they read the note itself;
--   - anyone else reads them only when the workspace published the text of
--     its anchored versions: the new documents.publish_snapshots, off by
--     default and, like publish_headings, changeable only by an admin or
--     owner of the workspace (documents_publish_snapshots_guard below).
--   - With publish_headings alone, public pages never get the text: the
--     server checks the snapshot against the chain and sends only its
--     headings, exactly what the audit page already shows for the latest
--     version.
--
-- Editors and up may insert, as they may anchor. They can't insert text whose
-- hash differs from the content_hash they give, and a content_hash the chain
-- doesn't hold for that version is a mismatch for every reader.
--
-- Deploy order: migration first, then code. The diff page and the ship panel
-- read this table and the new column; without them both fall back to what
-- they showed before (the select errors are treated as "no snapshots").
-- Not applied to the hosted project by this change.

alter table public.documents
  add column if not exists publish_snapshots boolean not null default false;

create table public.document_snapshots (
  document_id  uuid not null references public.documents(id) on delete cascade,
  version      integer not null check (version >= 1),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  markdown     text not null,
  source       text not null check (source in ('anchor', 'backfill')),
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (document_id, version),
  -- The row agrees with itself: its hash is its own text's. sha256() is
  -- built in since Postgres 11; convert_to gives the UTF-8 bytes the app
  -- hashes (lib/stellar/hash.ts).
  constraint document_snapshots_hash_is_text_hash
    check (content_hash = encode(sha256(convert_to(markdown, 'UTF8')), 'hex')),
  -- A note's text, not a file store: well above any real plan.
  constraint document_snapshots_markdown_size
    check (octet_length(markdown) <= 1048576)
);

alter table public.document_snapshots enable row level security;

revoke all on public.document_snapshots from anon, authenticated;
grant select on public.document_snapshots to anon, authenticated;
grant insert (document_id, version, content_hash, markdown, source, created_by)
  on public.document_snapshots to authenticated;

create policy "document snapshots - select as viewer" on public.document_snapshots
  for select to authenticated
  using (exists (
    select 1 from public.documents d
     where d.id = document_id
       and public.is_workspace_member(d.workspace_id, 'viewer')
  ));

-- Anyone may read a note's snapshots once its workspace published them. anon
-- can't select documents, so an inline `exists (select ... from documents)`
-- would never match for anon. A security-definer helper reads the one flag
-- instead, the way is_workspace_member reads membership; it says nothing
-- else about the note.
create function public.document_snapshots_published(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select d.publish_snapshots from public.documents d where d.id = p_document_id), false);
$$;

revoke execute on function public.document_snapshots_published(uuid) from public;
grant execute on function public.document_snapshots_published(uuid) to anon, authenticated;

create policy "document snapshots - select when published" on public.document_snapshots
  for select to anon, authenticated
  using (public.document_snapshots_published(document_id));

create policy "document snapshots - insert as editor" on public.document_snapshots
  for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and exists (
      select 1 from public.documents d
       where d.id = document_id
         and public.is_workspace_member(d.workspace_id, 'editor')
    )
  );

-- Publishing the text of anchored versions is the workspace's decision, as
-- publishing headings is (D-40): only an admin or owner may turn it on or
-- off, on an existing note or by creating one with it on. A separate trigger,
-- so documents_before_update and documents_before_insert stay as they are.
-- Not security definer: current_user must be the writer's own role.
create function public.documents_publish_snapshots_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated')
     and ((tg_op = 'INSERT' and new.publish_snapshots)
          or (tg_op = 'UPDATE' and new.publish_snapshots is distinct from old.publish_snapshots))
     and (current_user = 'anon'
          or not public.is_workspace_member(new.workspace_id, 'admin'))
  then
    raise exception 'only an admin of the workspace can change whether anchored text is public'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger documents_publish_snapshots_guard
  before insert or update on public.documents
  for each row execute function public.documents_publish_snapshots_guard();

revoke execute on function public.documents_publish_snapshots_guard() from public, anon, authenticated;
