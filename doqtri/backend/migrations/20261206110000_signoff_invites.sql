-- Review invites for DoqtriSignoff (WP-4.8, DOQ-75).
--
-- The contract is the record of who reviews a note (add_reviewer) and who
-- signed off (attest). What it can't hold is who was asked by email, or a
-- way for a reviewer to find the notes waiting for them. This table keeps
-- that, and nothing it holds ever counts as a sign-off: pages read
-- reviewers and attestations from the chain.
--
--   reviewer_address   the Stellar address the owner names on-chain
--                      (G… account or C… passkey smart wallet).
--   invited_email      set when the owner invited by email; lower case.
--   invitee_user_id    the Doqtri account behind the address, when there is
--                      one (resolved by the API, see the functions below),
--                      so it shows in that user's "Reviews" inbox.
--   invited_by         who invited.
--   revoked_at         set when the owner withdrew the invite.
--
-- One live invite per note and address. Writes go only through
-- /api/signoff/invites as the service role, which applies the invite rules
-- (lib/signoff/invites.ts): the inviter is an admin or owner of the note's
-- workspace, the address is a valid Stellar address and not the note's own
-- on-chain owner, an email belongs to a confirmed account with a passkey
-- wallet on this network, at most 20 live invites per note (the contract's
-- MAX_REVIEWERS). A client role can't insert, so it can't put an invite in
-- someone's inbox or skip those rules.
--
-- Reads: members of the note's workspace (viewer and up) see its invites,
-- and an invitee sees the invites naming them.
--
-- Not applied to the hosted project by this change; apply before deploying.

create table public.signoff_invites (
  id               uuid primary key default gen_random_uuid(),
  document_id      uuid not null references public.documents(id) on delete cascade,
  reviewer_address text not null check (reviewer_address ~ '^[GC][A-Z2-7]{55}$'),
  invited_email    text check (invited_email is null or (invited_email = lower(invited_email) and invited_email like '%_@_%')),
  invitee_user_id  uuid references auth.users(id) on delete set null,
  invited_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  revoked_at       timestamptz
);

create unique index signoff_invites_live_idx
  on public.signoff_invites (document_id, reviewer_address) where revoked_at is null;
create index signoff_invites_invitee_idx
  on public.signoff_invites (invitee_user_id) where revoked_at is null;

alter table public.signoff_invites enable row level security;

revoke all on public.signoff_invites from anon, authenticated;
grant select on public.signoff_invites to authenticated;

create policy "signoff invites - select as viewer" on public.signoff_invites
  for select to authenticated
  using (exists (
    select 1 from public.documents d
     where d.id = document_id
       and public.is_workspace_member(d.workspace_id, 'viewer')
  ));

create policy "signoff invites - select as invitee" on public.signoff_invites
  for select to authenticated
  using (invitee_user_id = (select auth.uid()));

-- The wallet behind an email, for "invite by email": only a confirmed
-- account with a passkey smart wallet on `p_network`. Service role only, so
-- nobody can probe which emails have accounts; the API also rate-limits it.
create function public.signoff_wallet_for_email(p_email text, p_network text)
returns table (user_id uuid, address text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, w.address
    from auth.users u
    join public.smart_wallets w on w.user_id = u.id and w.network = p_network
   where lower(u.email) = lower(trim(p_email))
     and u.email_confirmed_at is not null
   limit 1;
$$;

-- The account behind a Stellar address, so an invite by address also
-- reaches that user's inbox: a wallet sign-in account (G…) or a passkey
-- smart wallet (C…). Service role only.
create function public.signoff_user_for_address(p_address text, p_network text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select a.user_id from public.wallet_accounts a where a.address = p_address),
    (select w.user_id from public.smart_wallets w where w.address = p_address and w.network = p_network)
  );
$$;

revoke execute on function public.signoff_wallet_for_email(text, text) from public, anon, authenticated;
revoke execute on function public.signoff_user_for_address(text, text) from public, anon, authenticated;
grant execute on function public.signoff_wallet_for_email(text, text) to service_role;
grant execute on function public.signoff_user_for_address(text, text) to service_role;
