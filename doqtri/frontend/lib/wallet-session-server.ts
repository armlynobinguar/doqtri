import "server-only";
import { createClient, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { NETWORK } from "@/lib/stellar/smart-wallet-config";
import { walletEmail, walletPassword } from "@/lib/wallet-auth";

/**
 * Opens the Supabase session of a Stellar wallet (server-only). The caller
 * must already have proved the wallet's control: the SEP-53 challenge
 * (POST /api/auth/wallet) or a SEP-10 token (POST /api/auth/wallet/session,
 * WP-4.8, DOQ-65). An address alone is public information and never opens a
 * session, so this function is never reached without that proof.
 *
 * Idempotent: any number of calls for the same public key, including
 * concurrent ones from two tabs, end in a session for the same user. The
 * password is derived from the address, so every path converges on one
 * sign-in; the branches only exist to create or repair the user first.
 *
 * Repair only ever adopts a user this code made: one in `wallet_accounts`
 * or carrying `app_metadata.doqtri_wallet` (which only the service role can
 * write). An account someone else registered at the wallet's synthetic email
 * through a public sign-up is refused, never handed to the wallet.
 *
 * Answers `{ address, access_token, refresh_token }`, or an error response.
 */
export async function openWalletSession(address: string): Promise<Response> {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return Response.json({ error: "Server is not configured" }, { status: 500 });

  const email = walletEmail(address);
  const password = walletPassword(address);
  const admin = createSupabaseAdminClient();
  // Signs in with the service-role key, not the anon key: with CAPTCHA
  // protection on, Supabase Auth demands a captcha token for password sign-in
  // unless the request carries admin credentials (supabase/auth
  // internal/api/middleware.go, verifyCaptcha). This server-side sign-in has
  // no browser to solve one; the wallet proof the caller checked is its bot check.
  const authClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    secret,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const signIn = async (): Promise<Session | null> =>
    (await authClient.auth.signInWithPassword({ email, password })).data.session;

  const ok = (session: Session) => {
    return Response.json({
      address,
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
  };

  // 1. The common case: the user exists and the derived password matches.
  //    Only this route knows that password, so the user is ours.
  let session = await signIn();
  if (session) {
    await rememberWalletUser(admin, address, session.user.id);
    await markWalletUser(admin, address, session.user);
    return ok(session);
  }

  // 2. Known wallet whose password no longer matches (e.g. a rotated secret):
  //    repair it by id, found by primary key rather than a user scan.
  let found = await findWalletUser(admin, address, email);

  if (!found) {
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { wallet_address: address },
      app_metadata: { doqtri_wallet: address },
    });

    if (created?.user) {
      await rememberWalletUser(admin, address, created.user.id);
      session = await signIn();
      if (session) return ok(session);
      return Response.json({ error: "Failed to create session" }, { status: 500 });
    }

    const already =
      /already|registered|exists/i.test(createError?.message ?? "") ||
      createError?.status === 422;
    if (!already) {
      return Response.json(
        { error: createError?.message ?? "Could not create wallet user" },
        { status: 500 },
      );
    }

    // 3. Lost a race with a concurrent request for the same wallet: it created
    //    the user with this same password, so signing in now just works.
    session = await signIn();
    if (session) {
      await rememberWalletUser(admin, address, session.user.id);
      return ok(session);
    }
    found = await findWalletUser(admin, address, email, { scan: true });
    if (!found) {
      return Response.json(
        { error: "Wallet user exists but could not be loaded" },
        { status: 500 },
      );
    }
  }

  if ("unclaimed" in found) {
    console.warn(`[auth/wallet] refusing to adopt unmarked user at ${email}`);
    return Response.json(
      { error: "This wallet's account is in a conflicting state. Contact support." },
      { status: 409 },
    );
  }
  const userId = found.id;

  const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
    password,
    email_confirm: true,
    user_metadata: { wallet_address: address },
    app_metadata: { doqtri_wallet: address },
  });
  if (updateError) {
    return Response.json({ error: updateError.message }, { status: 500 });
  }
  await rememberWalletUser(admin, address, userId);

  session = await signIn();
  if (!session) {
    return Response.json({ error: "Failed to create session" }, { status: 500 });
  }
  return ok(session);
}

/**
 * Opens the session of the email account that owns passkey wallet `address`
 * (server-only; SEP-45, WP-4.8, DOQ-66). As with openWalletSession, the
 * caller has already proved control of the wallet: a SEP-45 token
 * (POST /api/auth/wallet/session).
 *
 * Unlike a G… wallet, a passkey wallet never makes a user. It belongs to an
 * email account: one `smart_wallets` row per network, written only by the
 * relay when it deploys the wallet, and removed with the account. Null when
 * the address is nobody's wallet here, or its account is gone, banned or
 * has no confirmed email (503 when Supabase could not say);
 * the caller answers that exactly as it answers an invalid token, so the
 * response does not say whether an address has an account.
 *
 * The account's password is its owner's, so the session comes from a
 * one-time sign-in link made and spent here and never emailed. The link is
 * for the owner's email, and both the link's user and the session's user
 * must be the wallet's owner: generateLink signs up an address it does not
 * know (possible only if the owner's email changes between the two calls),
 * and that user must never be the one signed in. The check stops that
 * sign-in; it does not undo the stray, unconfirmed user.
 */
export async function openSmartWalletSession(address: string): Promise<Response | null> {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return Response.json({ error: "Server is not configured" }, { status: 500 });
  const unavailable = () => Response.json({ error: "Sign-in is unavailable right now. Try again." }, { status: 503 });

  const admin = createSupabaseAdminClient();
  const { data: wallet, error } = await admin
    .from("smart_wallets")
    .select("user_id")
    .eq("network", NETWORK)
    .eq("address", address)
    .maybeSingle();
  if (error) return unavailable();
  const userId = wallet?.user_id as string | undefined;
  if (!userId) return null;

  // Only a real "no such user" or "banned" is answered like an unknown wallet; a failed call is a 503, never a 401.
  const { data: owner, error: ownerError } = await admin.auth.admin.getUserById(userId);
  if (ownerError) return ownerError.code === "user_not_found" || ownerError.status === 404 ? null : unavailable();
  const email = owner?.user?.email;
  // An unconfirmed email is refused: spending the link below would confirm it.
  if (!email || !owner.user.email_confirmed_at) return null;

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash || link.user?.id !== userId) return unavailable();

  // Service-role credentials, as in openWalletSession: no captcha is asked of a server-side sign-in.
  const authClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error: otpError } = await authClient.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (otpError) return otpError.code === "user_banned" ? null : unavailable();
  if (data.session?.user.id !== userId) return unavailable();
  return Response.json({
    address,
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
}

type FoundUser = { id: string } | { unclaimed: true };

/**
 * Looks the wallet up in `wallet_accounts`. With `scan`, falls back to paging
 * through every auth user — needed for wallets created before the mapping
 * table existed, or while its migration is not applied yet. A scanned user
 * counts only if it carries this route's marker; any other account at the
 * wallet's email comes back `unclaimed`.
 */
async function findWalletUser(
  admin: SupabaseClient,
  address: string,
  email: string,
  options: { scan?: boolean } = {},
): Promise<FoundUser | null> {
  const { data } = await admin
    .from("wallet_accounts")
    .select("user_id")
    .eq("address", address)
    .maybeSingle();
  if (data?.user_id) return { id: data.user_id as string };
  if (!options.scan) return null;

  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const { data: listed, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) return null;
    const match = listed.users.find((u) => u.email?.toLowerCase() === email);
    if (match) {
      return match.app_metadata?.doqtri_wallet === address ? { id: match.id } : { unclaimed: true };
    }
    if (listed.users.length < perPage) return null;
  }
}

/**
 * Best-effort: stamps users created before the marker existed. Only called
 * after the derived password matched, which proves the user is this route's.
 */
async function markWalletUser(admin: SupabaseClient, address: string, user: User): Promise<void> {
  if (user.app_metadata?.doqtri_wallet === address) return;
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: { doqtri_wallet: address },
  });
  if (error) console.warn(`[auth/wallet] marker not saved: ${error.message}`);
}

/** Best-effort: the mapping only speeds up repair, so a failed write is not fatal. */
async function rememberWalletUser(
  admin: SupabaseClient,
  address: string,
  userId: string,
): Promise<void> {
  const { error } = await admin
    .from("wallet_accounts")
    .upsert({ address, user_id: userId }, { onConflict: "address", ignoreDuplicates: true });
  if (error) console.warn(`[auth/wallet] mapping not saved: ${error.message}`);
}
