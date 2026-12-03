#![cfg(test)]
//! Runs DoqtriSignoff against the registry's real code:
//! `fixtures/doqtri_registry.wasm` is `contract/` built from main, byte for
//! byte the WASM deployed on testnet (hash checked below).

extern crate std;

use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::{
    Address as _, AuthorizedFunction, AuthorizedInvocation, Events, Ledger, MockAuth,
    MockAuthInvoke,
};
use soroban_sdk::{vec, Bytes, IntoVal};

mod registry {
    soroban_sdk::contractimport!(file = "fixtures/doqtri_registry.wasm");
}

const DEPLOYED_REGISTRY_WASM: &str =
    "ac258c879ef2220de79f8429e0cbc0beea5741215b2f64ca7260f50b37dfd82c";

struct Setup<'a> {
    env: &'a Env,
    registry_id: Address,
    registry: registry::Client<'a>,
    id: Address,
    client: DoqtriSignoffClient<'a>,
    /// Owns `plan` (version 3).
    owner: Address,
    reviewer: Address,
    stranger: Address,
}

fn s(env: &Env, text: &str) -> String {
    String::from_str(env, text)
}

fn hash(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

/// A registry with document `plan` at version 3, and DoqtriSignoff bound to
/// it. Every auth is mocked.
fn setup(env: &Env) -> Setup<'_> {
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.timestamp = 1_700_000_000;
    });
    let registry_id = env.register(registry::WASM, (Address::generate(env),));
    let id = env.register(DoqtriSignoff, (registry_id.clone(),));
    let t = Setup {
        env,
        registry: registry::Client::new(env, &registry_id),
        registry_id,
        client: DoqtriSignoffClient::new(env, &id),
        id,
        owner: Address::generate(env),
        reviewer: Address::generate(env),
        stranger: Address::generate(env),
    };
    t.registry
        .register_document(&t.owner, &t.plan(), &hash(env, 1));
    t.registry.update_document(&t.plan(), &hash(env, 2));
    t.registry.update_document(&t.plan(), &hash(env, 3));
    t
}

impl Setup<'_> {
    fn plan(&self) -> String {
        s(self.env, "plan")
    }

    /// Only `who`'s signature on `fn_name(args)` is available.
    fn sign_only(&self, who: &Address, fn_name: &str, args: soroban_sdk::Vec<soroban_sdk::Val>) {
        self.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &self.id,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    }

    /// Every registry ledger entry, with its TTL.
    fn registry_state(&self) -> std::vec::Vec<std::string::String> {
        let contract = soroban_sdk::xdr::ScAddress::from(&self.registry_id);
        self.env
            .to_ledger_snapshot()
            .ledger_entries
            .iter()
            .filter(|(k, _)| {
                matches!(&**k, soroban_sdk::xdr::LedgerKey::ContractData(d) if d.contract == contract)
            })
            .map(|e| std::format!("{e:?}"))
            .collect()
    }
}

#[test]
fn fixture_is_the_deployed_registry() {
    let env = Env::default();
    let wasm = Bytes::from_slice(&env, registry::WASM);
    let digest: BytesN<32> = env.crypto().sha256(&wasm).into();
    let hex: std::string::String = digest
        .to_array()
        .iter()
        .map(|b| std::format!("{b:02x}"))
        .collect();
    assert_eq!(hex, DEPLOYED_REGISTRY_WASM);
}

#[test]
fn owner_adds_and_removes_reviewer() {
    let env = Env::default();
    let t = setup(&env);
    assert_eq!(t.client.registry(), t.registry_id);

    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        env.auths()[0].0,
        t.owner,
        "add_reviewer is signed by the document owner"
    );
    assert_eq!(
        t.client.get_reviewers(&t.plan()),
        vec![
            &env,
            Reviewer {
                reviewer: t.reviewer.clone(),
                added_by: t.owner.clone(),
                added_at: 1_700_000_000,
                added_ledger: 1_000,
            }
        ]
    );

    t.client.remove_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(env.auths()[0].0, t.owner);
    assert_eq!(t.client.get_reviewers(&t.plan()).len(), 0);
    assert_eq!(t.client.get_reviewers(&s(&env, "unknown")).len(), 0);
}

#[test]
fn duplicate_add_and_unknown_remove_are_refused() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        t.client.try_add_reviewer(&t.plan(), &t.reviewer),
        Err(Ok(Error::ReviewerExists))
    );
    assert_eq!(
        t.client.try_remove_reviewer(&t.plan(), &t.stranger),
        Err(Ok(Error::NotReviewer))
    );
}

#[test]
fn reviewer_list_is_capped() {
    let env = Env::default();
    let t = setup(&env);
    for _ in 0..MAX_REVIEWERS {
        t.client.add_reviewer(&t.plan(), &Address::generate(&env));
    }
    assert_eq!(
        t.client.try_add_reviewer(&t.plan(), &t.reviewer),
        Err(Ok(Error::TooManyReviewers))
    );
}

#[test]
fn non_owner_cannot_add_or_remove() {
    let env = Env::default();
    let t = setup(&env);
    t.sign_only(
        &t.stranger,
        "add_reviewer",
        (t.plan(), t.stranger.clone()).into_val(&env),
    );
    assert_auth_refused(t.client.try_add_reviewer(&t.plan(), &t.stranger));

    env.mock_all_auths();
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.sign_only(
        &t.reviewer,
        "remove_reviewer",
        (t.plan(), t.reviewer.clone()).into_val(&env),
    );
    assert_auth_refused(t.client.try_remove_reviewer(&t.plan(), &t.reviewer));
    assert_eq!(t.client.get_reviewers(&t.plan()).len(), 1);
}

#[test]
fn workspace_owner_authorises_workspace_documents() {
    let env = Env::default();
    let t = setup(&env);
    let ws_owner = Address::generate(&env);
    let ws = s(&env, "ws");
    t.registry.create_workspace(&ws, &ws_owner);
    t.registry.add_editor(&ws, &ws_owner, &t.owner);
    t.registry.assign_document(&t.plan(), &ws);
    assert_eq!(t.registry.get_document(&t.plan()).owner, ws_owner);

    // The stored owner no longer counts.
    t.sign_only(
        &t.owner,
        "add_reviewer",
        (t.plan(), t.reviewer.clone()).into_val(&env),
    );
    assert_auth_refused(t.client.try_add_reviewer(&t.plan(), &t.reviewer));

    t.sign_only(
        &ws_owner,
        "add_reviewer",
        (t.plan(), t.reviewer.clone()).into_val(&env),
    );
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        t.client.get_reviewers(&t.plan()).get_unchecked(0).added_by,
        ws_owner
    );
}

#[test]
fn listed_reviewer_attests() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_050;
        l.timestamp = 1_700_000_300;
    });
    t.client.attest(&t.plan(), &2, &t.reviewer, &hash(&env, 9));
    assert_eq!(
        env.auths()[0].0,
        t.reviewer,
        "attest is signed by the reviewer"
    );

    let expected = Attestation {
        version: 2,
        reviewer: t.reviewer.clone(),
        note_hash: hash(&env, 9),
        // Version 2 is no longer current; the registry only keeps the latest hash.
        content_hash: None,
        ledger: 1_050,
        timestamp: 1_700_000_300,
    };
    assert_eq!(
        t.client.get_attestation(&t.plan(), &2, &t.reviewer),
        Some(expected.clone())
    );
    assert_eq!(t.client.get_attestation(&t.plan(), &3, &t.reviewer), None);
    assert_eq!(
        t.client.get_attestations(&t.plan(), &2),
        vec![&env, expected]
    );
    assert_eq!(t.client.get_attestations(&t.plan(), &3).len(), 0);

    // The current version is also fine, a separate record, and carries its hash.
    t.client.attest(&t.plan(), &3, &t.reviewer, &hash(&env, 9));
    let current = t
        .client
        .get_attestation(&t.plan(), &3, &t.reviewer)
        .unwrap();
    assert_eq!(current.content_hash, Some(hash(&env, 3)));
    assert_eq!(
        t.client.get_attestations(&t.plan(), &3),
        vec![&env, current]
    );
    assert_eq!(t.client.get_attestations(&t.plan(), &2).len(), 1);
}

#[test]
fn unlisted_and_removed_reviewers_are_refused() {
    let env = Env::default();
    let t = setup(&env);
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &1, &t.stranger, &hash(&env, 9)),
        Err(Ok(Error::NotReviewer))
    );

    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.client.attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9));
    t.client.remove_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &2, &t.reviewer, &hash(&env, 9)),
        Err(Ok(Error::NotReviewer))
    );
    // Removal never erases a signed attestation.
    assert!(t
        .client
        .get_attestation(&t.plan(), &1, &t.reviewer)
        .is_some());
}

#[test]
fn reviewer_cannot_attest_for_someone_else() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.sign_only(
        &t.stranger,
        "attest",
        (t.plan(), 1u32, t.reviewer.clone(), hash(&env, 9)).into_val(&env),
    );
    assert_auth_refused(
        t.client
            .try_attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9)),
    );
}

#[test]
fn duplicate_attestation_is_refused() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.client.attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9));
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &1, &t.reviewer, &hash(&env, 8)),
        Err(Ok(Error::AlreadyAttested))
    );
    assert_eq!(
        t.client
            .get_attestation(&t.plan(), &1, &t.reviewer)
            .unwrap()
            .note_hash,
        hash(&env, 9),
        "the first attestation is kept"
    );
}

#[test]
fn bad_versions_and_missing_documents_are_refused() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &0, &t.reviewer, &hash(&env, 9)),
        Err(Ok(Error::InvalidVersion))
    );
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &4, &t.reviewer, &hash(&env, 9)),
        Err(Ok(Error::InvalidVersion))
    );

    let missing = s(&env, "missing");
    assert_eq!(
        t.client
            .try_attest(&missing, &1, &t.reviewer, &hash(&env, 9)),
        Err(Ok(Error::DocumentNotFound))
    );
    assert_eq!(
        t.client.try_add_reviewer(&missing, &t.reviewer),
        Err(Ok(Error::DocumentNotFound))
    );
    assert_eq!(
        t.client.try_remove_reviewer(&missing, &t.reviewer),
        Err(Ok(Error::DocumentNotFound))
    );
}

#[test]
fn attestations_per_version_are_capped() {
    let env = Env::default();
    let t = setup(&env);
    // Removing and naming reviewers lets more than MAX_REVIEWERS sign one version.
    for _ in 0..MAX_ATTESTATIONS_PER_VERSION {
        let r = Address::generate(&env);
        t.client.add_reviewer(&t.plan(), &r);
        t.client.attest(&t.plan(), &1, &r, &hash(&env, 9));
        t.client.remove_reviewer(&t.plan(), &r);
    }
    let full = t.client.get_attestations(&t.plan(), &1);
    assert_eq!(full.len(), MAX_ATTESTATIONS_PER_VERSION);
    {
        use soroban_sdk::xdr::ToXdr;
        // About 11.6 KB measured; keep the whole-entry read small.
        assert!(full.to_xdr(&env).len() < 16 * 1024);
    }
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9)),
        Err(Ok(Error::TooManyAttestations))
    );
    // Other versions are unaffected.
    t.client.attest(&t.plan(), &2, &t.reviewer, &hash(&env, 9));
}

#[test]
fn no_per_document_cap() {
    // Its ledger snapshot would be about 1 MB; nothing reads it.
    let env = Env::new_with_config(soroban_sdk::testutils::EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let t = setup(&env);
    let versions = 101u32;
    for seed in 4..=versions {
        t.registry
            .update_document(&t.plan(), &hash(&env, seed as u8));
    }
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    for version in 1..=versions {
        t.client
            .attest(&t.plan(), &version, &t.reviewer, &hash(&env, 9));
    }
    assert!(t
        .client
        .get_attestation(&t.plan(), &versions, &t.reviewer)
        .is_some());
}

#[test]
fn readded_reviewer_cannot_attest_the_same_version_again() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.client.attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9));
    t.client.remove_reviewer(&t.plan(), &t.reviewer);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        t.client
            .try_attest(&t.plan(), &1, &t.reviewer, &hash(&env, 8)),
        Err(Ok(Error::AlreadyAttested))
    );
    assert_eq!(t.client.get_attestations(&t.plan(), &1).len(), 1);
}

#[test]
fn workspace_transfer_moves_reviewer_rights() {
    let env = Env::default();
    let t = setup(&env);
    let old_owner = Address::generate(&env);
    let new_owner = Address::generate(&env);
    let ws = s(&env, "ws");
    t.registry.create_workspace(&ws, &old_owner);
    t.registry.add_editor(&ws, &old_owner, &t.owner);
    t.registry.assign_document(&t.plan(), &ws);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.registry.transfer_workspace(&ws, &old_owner, &new_owner);

    let add = (t.plan(), t.stranger.clone());
    let remove = (t.plan(), t.reviewer.clone());
    t.sign_only(&old_owner, "add_reviewer", add.clone().into_val(&env));
    assert_auth_refused(t.client.try_add_reviewer(&t.plan(), &t.stranger));
    t.sign_only(&old_owner, "remove_reviewer", remove.clone().into_val(&env));
    assert_auth_refused(t.client.try_remove_reviewer(&t.plan(), &t.reviewer));

    t.sign_only(&new_owner, "add_reviewer", add.into_val(&env));
    t.client.add_reviewer(&t.plan(), &t.stranger);
    t.sign_only(&new_owner, "remove_reviewer", remove.into_val(&env));
    t.client.remove_reviewer(&t.plan(), &t.reviewer);
    let list = t.client.get_reviewers(&t.plan());
    assert_eq!(list.len(), 1);
    assert_eq!(list.get_unchecked(0).added_by, new_owner);
}

#[test]
fn smart_wallet_owner_and_reviewer_sign() {
    let env = Env::default();
    let t = setup(&env);
    // Address::generate gives a contract (C...) address, as a smart wallet
    // has; mock_auths answers its __check_auth with a mock account contract.
    let owner = Address::generate(&env);
    let reviewer = Address::generate(&env);
    assert!(strkey(&owner).starts_with('C') && strkey(&reviewer).starts_with('C'));
    let doc = s(&env, "wallet-doc");
    t.registry.register_document(&owner, &doc, &hash(&env, 1));

    t.sign_only(
        &owner,
        "add_reviewer",
        (doc.clone(), reviewer.clone()).into_val(&env),
    );
    t.client.add_reviewer(&doc, &reviewer);
    let attest_args = (doc.clone(), 1u32, reviewer.clone(), hash(&env, 9));
    t.sign_only(&reviewer, "attest", attest_args.clone().into_val(&env));
    t.client.attest(&doc, &1, &reviewer, &hash(&env, 9));
    assert!(t.client.get_attestation(&doc, &1, &reviewer).is_some());
}

#[test]
fn classic_account_owner_and_reviewer_sign() {
    let env = Env::default();
    let t = setup(&env);
    // soroban-sdk 22's mock_auths takes only contract addresses, so a G...
    // account is checked through mock_all_auths plus the recorded signer.
    let owner = Address::from_str(
        &env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    let reviewer = Address::from_str(
        &env,
        "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
    );
    let doc = s(&env, "account-doc");
    t.registry.register_document(&owner, &doc, &hash(&env, 1));

    t.client.add_reviewer(&doc, &reviewer);
    assert_eq!(
        env.auths(),
        std::vec![(
            owner.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    t.id.clone(),
                    Symbol::new(&env, "add_reviewer"),
                    (doc.clone(), reviewer.clone()).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
    t.client.attest(&doc, &1, &reviewer, &hash(&env, 9));
    assert_eq!(env.auths()[0].0, reviewer);
    assert!(t.client.get_attestation(&doc, &1, &reviewer).is_some());
}

/// The call aborted in the host (a refused authorization or a panic; sdk 22
/// reports both as Abort), as opposed to one of this contract's errors.
fn assert_aborted<T: core::fmt::Debug, C: core::fmt::Debug>(r: Result<T, Result<Error, C>>) {
    assert_eq!(std::format!("{r:?}"), "Err(Err(Abort))");
}

use assert_aborted as assert_auth_refused;

/// An address's strkey (G... or C...).
fn strkey(a: &Address) -> std::string::String {
    let s = a.to_string();
    let mut buf = std::vec![0u8; s.len() as usize];
    s.copy_into_slice(&mut buf);
    std::string::String::from_utf8(buf).unwrap()
}

#[test]
fn events_are_emitted() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        env.events().all(),
        vec![
            &env,
            (
                t.id.clone(),
                (symbol_short!("signoff"), symbol_short!("add"), t.plan()).into_val(&env),
                (t.reviewer.clone(), t.owner.clone()).into_val(&env),
            )
        ]
    );

    t.client.attest(&t.plan(), &3, &t.reviewer, &hash(&env, 9));
    assert_eq!(
        env.events().all(),
        vec![
            &env,
            (
                t.id.clone(),
                (symbol_short!("signoff"), symbol_short!("attest"), t.plan()).into_val(&env),
                (3u32, t.reviewer.clone(), hash(&env, 9)).into_val(&env),
            )
        ]
    );

    t.client.remove_reviewer(&t.plan(), &t.reviewer);
    assert_eq!(
        env.events().all(),
        vec![
            &env,
            (
                t.id.clone(),
                (symbol_short!("signoff"), symbol_short!("remove"), t.plan()).into_val(&env),
                (t.reviewer.clone(), t.owner.clone()).into_val(&env),
            )
        ]
    );
}

#[test]
fn full_flow_leaves_the_registry_untouched() {
    let env = Env::default();
    let t = setup(&env);
    let before = t.registry_state();
    assert!(!before.is_empty());

    t.client.add_reviewer(&t.plan(), &t.reviewer);
    t.client.add_reviewer(&t.plan(), &t.stranger);
    t.client.attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9));
    t.client.attest(&t.plan(), &3, &t.stranger, &hash(&env, 9));
    t.client.remove_reviewer(&t.plan(), &t.stranger);
    let _ = t
        .client
        .try_attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9));
    let _ = t.client.try_add_reviewer(&s(&env, "missing"), &t.reviewer);

    assert_eq!(t.registry_state(), before);
}

#[test]
fn writes_extend_ttl() {
    let env = Env::default();
    let t = setup(&env);
    t.client.add_reviewer(&t.plan(), &t.reviewer);
    let reviewers_key = DataKey::Reviewers(t.plan());
    let attestations_key = DataKey::Attestations(t.plan(), 1);
    let ttl = |key: &DataKey| env.as_contract(&t.id, || env.storage().persistent().get_ttl(key));
    let instance_ttl = || env.as_contract(&t.id, || env.storage().instance().get_ttl());
    assert_eq!(ttl(&reviewers_key), TTL_EXTEND);
    assert_eq!(instance_ttl(), TTL_EXTEND);

    // The registry's own instance and code are kept alive on the network by
    // the TTL keeper; do the same here so only this contract's TTLs are tested.
    env.deployer()
        .extend_ttl(t.registry_id.clone(), TTL_EXTEND, TTL_EXTEND);
    // 61 days on, both are under the 30-day threshold; a write renews them.
    env.ledger()
        .with_mut(|l| l.sequence_number += DAY_IN_LEDGERS * 61);
    assert!(ttl(&reviewers_key) < TTL_THRESHOLD);
    t.client.attest(&t.plan(), &1, &t.reviewer, &hash(&env, 9));
    assert_eq!(ttl(&attestations_key), TTL_EXTEND);
    assert_eq!(ttl(&reviewers_key), TTL_EXTEND);
    assert_eq!(instance_ttl(), TTL_EXTEND);
}

/// A registry whose `Document` has a field the deployed one lacks, as a
/// future upgrade might add; "missing" gives its error #2, "broken" #7.
mod stub {
    use soroban_sdk::{
        contract, contracterror, contractimpl, contracttype, symbol_short, Address, BytesN, Env,
        String,
    };

    #[contracterror]
    #[derive(Copy, Clone, Debug, Eq, PartialEq)]
    #[repr(u32)]
    pub enum StubError {
        DocumentNotFound = 2,
        Other = 7,
    }

    #[contracttype]
    #[derive(Clone)]
    pub struct DocumentV4 {
        pub owner: Address,
        pub content_hash: BytesN<32>,
        pub version: u32,
        pub node_count: u32,
        pub updated_at: u64,
        pub license: String,
    }

    #[contract]
    pub struct StubRegistry;

    #[contractimpl]
    impl StubRegistry {
        pub fn __constructor(env: Env, owner: Address) {
            env.storage()
                .instance()
                .set(&symbol_short!("owner"), &owner);
        }

        pub fn get_document(env: Env, doc_id: String) -> Result<DocumentV4, StubError> {
            if doc_id == String::from_str(&env, "missing") {
                return Err(StubError::DocumentNotFound);
            }
            if doc_id == String::from_str(&env, "broken") {
                return Err(StubError::Other);
            }
            Ok(DocumentV4 {
                owner: env
                    .storage()
                    .instance()
                    .get(&symbol_short!("owner"))
                    .unwrap(),
                content_hash: BytesN::from_array(&env, &[7; 32]),
                version: 2,
                node_count: 0,
                updated_at: 0,
                license: String::from_str(&env, "MIT"),
            })
        }
    }
}

fn stub_setup(env: &Env) -> (DoqtriSignoffClient<'_>, Address) {
    env.mock_all_auths();
    let owner = Address::generate(env);
    let registry_id = env.register(stub::StubRegistry, (owner.clone(),));
    let id = env.register(DoqtriSignoff, (registry_id,));
    (DoqtriSignoffClient::new(env, &id), owner)
}

#[test]
fn extra_registry_fields_are_ignored() {
    let env = Env::default();
    let (client, owner) = stub_setup(&env);
    let doc = s(&env, "doc");
    let reviewer = Address::generate(&env);
    client.add_reviewer(&doc, &reviewer);
    assert_eq!(client.get_reviewers(&doc).get_unchecked(0).added_by, owner);
    client.attest(&doc, &2, &reviewer, &hash(&env, 9));
    assert_eq!(
        client
            .get_attestation(&doc, &2, &reviewer)
            .unwrap()
            .content_hash,
        Some(hash(&env, 7))
    );
    assert_eq!(
        client.try_attest(&doc, &3, &reviewer, &hash(&env, 9)),
        Err(Ok(Error::InvalidVersion))
    );
    assert_eq!(
        client.try_add_reviewer(&s(&env, "missing"), &reviewer),
        Err(Ok(Error::DocumentNotFound))
    );
}

#[test]
fn other_registry_errors_abort() {
    let env = Env::default();
    let (client, _) = stub_setup(&env);
    let broken = s(&env, "broken");
    let reviewer = Address::generate(&env);
    // Registry error #7 is not passed through as this contract's #7.
    assert_aborted(client.try_add_reviewer(&broken, &reviewer));
    assert_aborted(client.try_attest(&broken, &1, &reviewer, &hash(&env, 9)));
}
