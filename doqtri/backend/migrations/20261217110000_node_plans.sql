-- Who owns a mindmap node, and when it is due (WP-1.7).
--
-- One row per node that has an owner or a due date: `root` for the whole
-- note, else a heading (`h<n>`), as for comment threads
-- (20261217100000_note_comments.sql). Headings only (D-11). Saves move rows
-- with their headings; `detached` marks one whose heading is gone.
--
-- Whether the work is done is not kept here: the ledger says so, in the
-- node's status. But the ledger stores a status by node id, and ids are
-- positional, so after a heading is inserted above, "h1 is Verified" is
-- about the heading that was h1 then. So a row remembers where its heading
-- has been:
--
--   node_since  when the heading came to its current id; null while it has
--               been there since the row was made
--   trail       its earlier ids, oldest first: [{node_id, from, to}]
--
-- and lib/plans/progress.ts takes a status only from the id the heading had
-- when that status was signed.
--
-- Every member of the workspace reads; editors and up write (D-14), only
-- through set_node_plan(). An owner is a member of the workspace when they
-- are given the node; if they leave, the row stays and the app shows a
-- former member. Nothing here goes on-chain or into the note's hash.
--
-- Not applied to the hosted project by this change; apply before deploying,
-- after 20261217100000_note_comments.sql.

create table public.node_plans (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  node_id     text not null check (node_id ~ '^(root|h(0|[1-9][0-9]{0,8}))$'),
  node_label  text not null default '' check (char_length(node_label) <= 1000),
  detached    boolean not null default false,
  owner_id    uuid references auth.users(id) on delete set null,
  due_on      date check (due_on between date '2000-01-01' and date '2100-12-31'),
  node_since  timestamptz,
  trail       jsonb not null default '[]'::jsonb check (jsonb_typeof(trail) = 'array'),
  updated_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Checked at the end of each statement, so one save can move two rows past
  -- each other, as for node_links.
  constraint node_plans_document_id_node_id_key
    unique (document_id, node_id) deferrable initially immediate
);

create index node_plans_owner_idx on public.node_plans (owner_id) where owner_id is not null;

alter table public.node_plans enable row level security;
revoke all on public.node_plans from anon, authenticated;
grant select on public.node_plans to authenticated;

create policy "node plans - select as viewer" on public.node_plans
  for select to authenticated
  using (exists (
    select 1 from public.documents d
     where d.id = document_id
       and public.is_workspace_member(d.workspace_id, 'viewer')
  ));


-- Sets a node's owner and due date, both at once; with neither, the node has
-- no plan and its row goes. Editors and up.
create function public.set_node_plan(
  p_document_id uuid,
  p_node_id     text,
  p_node_label  text,
  p_owner_id    uuid,
  p_due_on      date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace uuid;
  v_label     text := case when p_node_id = 'root' then '' else btrim(p_node_label) end;
  v_owner     uuid;
begin
  -- The note's row is share-locked, so a save can't move headings meanwhile.
  select d.workspace_id into v_workspace from public.documents d where d.id = p_document_id for share;
  if v_workspace is null or not public.is_workspace_member(v_workspace, 'viewer') then
    raise exception 'Note not found' using errcode = 'no_data_found';
  end if;
  if not public.is_workspace_member(v_workspace, 'editor') then
    raise exception 'Only editors can set owners and due dates' using errcode = 'insufficient_privilege';
  end if;

  if p_owner_id is null and p_due_on is null then
    delete from public.node_plans where document_id = p_document_id and node_id = p_node_id;
    return;
  end if;

  select p.owner_id into v_owner from public.node_plans p where p.document_id = p_document_id and p.node_id = p_node_id;
  -- Someone who has since left may stay while the date changes, but can't be given more.
  if p_owner_id is not null and p_owner_id is distinct from v_owner and not exists (
    select 1 from public.workspace_members m where m.workspace_id = v_workspace and m.user_id = p_owner_id
  ) then
    raise exception 'The owner must be a member of this workspace' using errcode = 'check_violation';
  end if;

  -- Two tries: a teammate may add the same node's row between the two statements.
  for i in 1..2 loop
    -- A row whose heading is gone, or that was about another heading, starts over.
    update public.node_plans p
       set owner_id   = p_owner_id,
           due_on     = p_due_on,
           node_label = v_label,
           detached   = false,
           node_since = case when p.detached then now() else p.node_since end,
           trail      = case when p.detached then '[]'::jsonb else p.trail end,
           updated_by = auth.uid(),
           updated_at = now()
     where p.document_id = p_document_id and p.node_id = p_node_id;
    if found then
      return;
    end if;
    begin
      insert into public.node_plans (document_id, node_id, node_label, owner_id, due_on, updated_by)
      values (p_document_id, p_node_id, v_label, p_owner_id, p_due_on, auth.uid());
      return;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$$;

-- Applies one save's moves, as remap_comment_threads() does, and notes on a
-- row that moves which id it left and when. The trail keeps the last ten.
create function public.remap_node_plans(p_document_id uuid, p_version bigint, p_changes jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_count   integer;
begin
  select d.version into v_version from public.documents d where d.id = p_document_id for share;
  if v_version is null or v_version is distinct from p_version then
    return null;
  end if;
  update public.node_plans p
     set node_id    = c.node_id,
         node_label = coalesce(c.node_label, p.node_label),
         detached   = c.detached,
         node_since = case when c.node_id = p.node_id then p.node_since else now() end,
         trail      = case when c.node_id = p.node_id then p.trail else
                        (case when jsonb_array_length(p.trail) >= 10 then p.trail - 0 else p.trail end)
                        || jsonb_build_array(jsonb_build_object('node_id', p.node_id, 'from', p.node_since, 'to', now()))
                      end
    from jsonb_to_recordset(coalesce(p_changes, '[]'::jsonb))
         as c(id uuid, node_id text, node_label text, detached boolean)
   where p.id = c.id
     and p.document_id = p_document_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.set_node_plan(uuid, text, text, uuid, date) from public, anon;
grant execute on function public.set_node_plan(uuid, text, text, uuid, date) to authenticated;
revoke execute on function public.remap_node_plans(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.remap_node_plans(uuid, bigint, jsonb) to service_role;
