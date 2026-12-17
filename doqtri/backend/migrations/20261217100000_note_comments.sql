-- Comments on a note or one of its headings, and @mentions (WP-1.7).
--
--   comment_threads   a conversation about one place in a note.
--     node_id, node_label   the mindmap node it is about: `root` for the note
--                           itself, else a heading (`h<n>`) with the text it
--                           had. Only headings, never concept-map nodes
--                           (D-11), as for links and node status: a concept
--                           map is rebuilt by AI and its ids mean nothing
--                           afterwards. A heading's id is positional, so
--                           every save moves threads along with their
--                           headings (lib/node-anchors.ts), as it does links
--                           (R-03).
--     detached              the heading was deleted, or can't be told apart
--                           any more. The thread stays readable.
--     resolved_at           set when someone resolved it. A reply reopens it.
--   note_comments     what was said, oldest first. Plain text; a mention is
--                     stored as `@{<user id>}`, never a name, so no email
--                     stays behind in other people's comments when an
--                     account is deleted (D-63).
--   comment_mentions  who a comment mentions, taken from its text here and
--                     not from the client, and whether they have read it.
--
-- Comments are about the plan, not part of it: they never enter the note's
-- text, its hash or the chain, and the public pages don't show them.
--
-- Who may what: every member of the note's workspace reads and comments,
-- viewers too, since commenting changes nothing in the note (D-14 keeps
-- editing from them). Authors edit their own comments; authors, admins and
-- owners delete; whoever started a thread, and editors and up, resolve it.
-- Clients only read these tables. Every write goes through the functions
-- below, which check the caller themselves.
--
-- Deleting an account keeps its comments without its name, and drops its
-- mentions.
--
-- Not applied to the hosted project by this change; apply before deploying.

create table public.comment_threads (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  node_id     text not null default 'root' check (node_id ~ '^(root|h(0|[1-9][0-9]{0,8}))$'),
  node_label  text not null default '' check (char_length(node_label) <= 1000),
  detached    boolean not null default false,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz
);

create table public.note_comments (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.comment_threads(id) on delete cascade,
  author_id  uuid references auth.users(id) on delete set null,
  body       text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz
);

create table public.comment_mentions (
  comment_id uuid not null references public.note_comments(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at    timestamptz,
  primary key (comment_id, user_id)
);

create index comment_threads_document_idx on public.comment_threads (document_id, created_at);
create index note_comments_thread_idx on public.note_comments (thread_id, created_at);
create index note_comments_author_idx on public.note_comments (author_id, created_at);
create index comment_mentions_user_idx on public.comment_mentions (user_id, created_at desc);

alter table public.comment_threads enable row level security;
alter table public.note_comments enable row level security;
alter table public.comment_mentions enable row level security;

revoke all on public.comment_threads, public.note_comments, public.comment_mentions from anon, authenticated;
grant select on public.comment_threads, public.note_comments, public.comment_mentions to authenticated;

create policy "comment threads - select as viewer" on public.comment_threads
  for select to authenticated
  using (exists (
    select 1 from public.documents d
     where d.id = document_id
       and public.is_workspace_member(d.workspace_id, 'viewer')
  ));

create policy "note comments - select as viewer" on public.note_comments
  for select to authenticated
  using (exists (
    select 1
      from public.comment_threads t
      join public.documents d on d.id = t.document_id
     where t.id = thread_id
       and public.is_workspace_member(d.workspace_id, 'viewer')
  ));

create policy "comment mentions - select own" on public.comment_mentions
  for select to authenticated
  using (user_id = (select auth.uid()));


-- ---------------------------------------------------------------------------
-- Writing
-- ---------------------------------------------------------------------------

-- The workspace of a note the caller belongs to; otherwise it raises, with
-- the same words whether the note is missing or someone else's.
create function public.comment_workspace(p_document_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace uuid;
begin
  select d.workspace_id into v_workspace from public.documents d where d.id = p_document_id;
  if v_workspace is null or not public.is_workspace_member(v_workspace, 'viewer') then
    raise exception 'Note not found' using errcode = 'no_data_found';
  end if;
  return v_workspace;
end;
$$;

-- Brings a comment's mentions in line with its text: current members of the
-- workspace only, never its author. Someone already mentioned keeps their
-- read mark, so fixing a typo doesn't notify them twice.
create function public.sync_comment_mentions(p_comment_id uuid, p_workspace_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  with mentioned as (
    select distinct m.user_id
      from public.note_comments c
     cross join lateral regexp_matches(
             c.body, '@\{([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}', 'g') as found(ids)
      join public.workspace_members m
        on m.workspace_id = p_workspace_id and m.user_id = (found.ids[1])::uuid
     where c.id = p_comment_id
       and m.user_id is distinct from c.author_id
  ), dropped as (
    delete from public.comment_mentions x
     where x.comment_id = p_comment_id
       and x.user_id not in (select user_id from mentioned)
  )
  insert into public.comment_mentions (comment_id, user_id)
  select p_comment_id, user_id from mentioned
  on conflict do nothing;
$$;

-- Comments on a note: a reply when p_thread_id is given, else a new thread
-- on p_node_id. Returns the thread and the comment.
create function public.add_comment(
  p_document_id uuid,
  p_body        text,
  p_thread_id   uuid default null,
  p_node_id     text default 'root',
  p_node_label  text default ''
)
returns table (thread_id uuid, comment_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := auth.uid();
  v_workspace uuid := public.comment_workspace(p_document_id);
  v_thread    uuid := p_thread_id;
  v_comment   uuid;
begin
  if (select count(*) from public.note_comments c
       where c.author_id = v_user and c.created_at > now() - interval '1 minute') >= 20 then
    raise exception 'That''s a lot of comments in a minute. Wait a little and try again.'
      using errcode = 'program_limit_exceeded';
  end if;

  if v_thread is null then
    insert into public.comment_threads (document_id, node_id, node_label, created_by)
    values (p_document_id, p_node_id, case when p_node_id = 'root' then '' else btrim(p_node_label) end, v_user)
    returning id into v_thread;
  else
    update public.comment_threads t
       set resolved_at = null, resolved_by = null
     where t.id = v_thread and t.document_id = p_document_id;
    if not found then
      raise exception 'This thread is gone' using errcode = 'no_data_found';
    end if;
  end if;

  insert into public.note_comments (thread_id, author_id, body)
  values (v_thread, v_user, btrim(p_body))
  returning id into v_comment;
  perform public.sync_comment_mentions(v_comment, v_workspace);
  return query select v_thread, v_comment;
end;
$$;

-- Changes the caller's own comment, while they are still in the workspace.
create function public.edit_comment(p_comment_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document  uuid;
  v_author    uuid;
  v_workspace uuid;
begin
  select t.document_id, c.author_id into v_document, v_author
    from public.note_comments c join public.comment_threads t on t.id = c.thread_id
   where c.id = p_comment_id;
  if v_document is null then
    raise exception 'This comment is gone' using errcode = 'no_data_found';
  end if;
  v_workspace := public.comment_workspace(v_document);
  if v_author is distinct from auth.uid() then
    raise exception 'Only its author can edit a comment' using errcode = 'insufficient_privilege';
  end if;
  update public.note_comments set body = btrim(p_body), edited_at = now() where id = p_comment_id;
  perform public.sync_comment_mentions(p_comment_id, v_workspace);
end;
$$;

-- Deletes a comment: its author, or an admin or owner of the workspace. The
-- thread goes with its last comment; its row is locked first, so a reply
-- landing at the same moment is not lost with it.
create function public.delete_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_thread   uuid;
  v_document uuid;
  v_author   uuid;
begin
  select t.id, t.document_id, c.author_id into v_thread, v_document, v_author
    from public.note_comments c join public.comment_threads t on t.id = c.thread_id
   where c.id = p_comment_id
     for update of t;
  if v_document is null then
    raise exception 'This comment is gone' using errcode = 'no_data_found';
  end if;
  if not public.is_workspace_member(public.comment_workspace(v_document), 'admin')
     and v_author is distinct from auth.uid() then
    raise exception 'Only its author or an admin can delete a comment' using errcode = 'insufficient_privilege';
  end if;
  delete from public.note_comments where id = p_comment_id;
  delete from public.comment_threads t
   where t.id = v_thread
     and not exists (select 1 from public.note_comments c where c.thread_id = v_thread);
end;
$$;

-- Resolves or reopens a thread: whoever started it, or an editor and up.
create function public.set_thread_resolved(p_thread_id uuid, p_resolved boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document uuid;
  v_starter  uuid;
begin
  select t.document_id, t.created_by into v_document, v_starter
    from public.comment_threads t where t.id = p_thread_id;
  if v_document is null then
    raise exception 'This thread is gone' using errcode = 'no_data_found';
  end if;
  if not public.is_workspace_member(public.comment_workspace(v_document), 'editor')
     and v_starter is distinct from auth.uid() then
    raise exception 'Only an editor, or whoever started it, can resolve a thread' using errcode = 'insufficient_privilege';
  end if;
  update public.comment_threads
     set resolved_at = case when p_resolved then now() end,
         resolved_by = case when p_resolved then auth.uid() end
   where id = p_thread_id;
end;
$$;


-- ---------------------------------------------------------------------------
-- The mentions inbox
-- ---------------------------------------------------------------------------

-- The caller's mentions, newest first, in workspaces they still belong to.
-- `people` names a comment's author and whoever it mentions, as the
-- workspace's members see them; someone who has left isn't named.
create function public.my_mentions(p_limit integer default 50)
returns table (comment_id uuid, thread_id uuid, document_id uuid, document_title text, workspace_id uuid,
               node_id text, node_label text, detached boolean, body text, author_id uuid, people jsonb,
               created_at timestamptz, read_at timestamptz, resolved boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, t.id, d.id, d.title, d.workspace_id, t.node_id, t.node_label, t.detached, c.body, c.author_id,
         (select coalesce(jsonb_object_agg(w.user_id, public.account_label(w.user_id)), '{}'::jsonb)
            from public.workspace_members w
           where w.workspace_id = d.workspace_id
             and (w.user_id = c.author_id
                  or exists (select 1 from public.comment_mentions o where o.comment_id = c.id and o.user_id = w.user_id))),
         c.created_at, x.read_at, t.resolved_at is not null
    from public.comment_mentions x
    join public.note_comments c on c.id = x.comment_id
    join public.comment_threads t on t.id = c.thread_id
    join public.documents d on d.id = t.document_id
   where x.user_id = (select auth.uid())
     and public.is_workspace_member(d.workspace_id, 'viewer')
   order by c.created_at desc, c.id
   limit least(greatest(p_limit, 1), 100);
$$;

create function public.unread_mentions()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
    from public.comment_mentions x
    join public.note_comments c on c.id = x.comment_id
    join public.comment_threads t on t.id = c.thread_id
    join public.documents d on d.id = t.document_id
   where x.user_id = (select auth.uid())
     and x.read_at is null
     and public.is_workspace_member(d.workspace_id, 'viewer');
$$;

-- Marks the caller's mentions read: those in one thread, or all of them.
create function public.mark_mentions_read(p_thread_id uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.comment_mentions x
     set read_at = now()
    from public.note_comments c
   where c.id = x.comment_id
     and x.user_id = (select auth.uid())
     and x.read_at is null
     and (p_thread_id is null or c.thread_id = p_thread_id);
$$;


-- ---------------------------------------------------------------------------
-- Following headings
-- ---------------------------------------------------------------------------

-- Applies one save's moves, as apply_node_link_remap() does for links: only
-- while the note is still at p_version, else null, as the later save works
-- out its own from the newer text.
create function public.remap_comment_threads(p_document_id uuid, p_version bigint, p_changes jsonb)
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
  update public.comment_threads t
     set node_id    = c.node_id,
         node_label = coalesce(c.node_label, t.node_label),
         detached   = c.detached
    from jsonb_to_recordset(coalesce(p_changes, '[]'::jsonb))
         as c(id uuid, node_id text, node_label text, detached boolean)
   where t.id = c.id
     and t.document_id = p_document_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


revoke execute on function public.comment_workspace(uuid) from public, anon, authenticated;
revoke execute on function public.sync_comment_mentions(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.add_comment(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.add_comment(uuid, text, uuid, text, text) to authenticated;
revoke execute on function public.edit_comment(uuid, text) from public, anon;
grant execute on function public.edit_comment(uuid, text) to authenticated;
revoke execute on function public.delete_comment(uuid) from public, anon;
grant execute on function public.delete_comment(uuid) to authenticated;
revoke execute on function public.set_thread_resolved(uuid, boolean) from public, anon;
grant execute on function public.set_thread_resolved(uuid, boolean) to authenticated;
revoke execute on function public.my_mentions(integer) from public, anon;
grant execute on function public.my_mentions(integer) to authenticated;
revoke execute on function public.unread_mentions() from public, anon;
grant execute on function public.unread_mentions() to authenticated;
revoke execute on function public.mark_mentions_read(uuid) from public, anon;
grant execute on function public.mark_mentions_read(uuid) to authenticated;
revoke execute on function public.remap_comment_threads(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.remap_comment_threads(uuid, bigint, jsonb) to service_role;
