#![no_std]
//! DoqtriSignoff: a document's owner names reviewers by Stellar address, and
//! a listed reviewer signs a write-once attestation accepting one anchored
//! version. Reads the DoqtriRegistry; never writes to it. No admin, no
//! upgrade, no import: once deployed, its code and recorded attestations
//! can't be changed.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short, Address,
    BytesN, Env, Map, String, Symbol, TryFromVal, Val, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The registry has no document with this id.
    DocumentNotFound = 1,
    /// The address is not on the document's reviewer list.
    NotReviewer = 2,
    /// `add_reviewer` was given an address already on the list.
    ReviewerExists = 3,
    /// The document already has `MAX_REVIEWERS` reviewers.
    TooManyReviewers = 4,
    /// `attest` was given version 0 or a version above the registry's current one.
    InvalidVersion = 5,
    /// This reviewer already attested this version of this document.
    AlreadyAttested = 6,
    /// This version already holds `MAX_ATTESTATIONS_PER_VERSION` attestations.
    TooManyAttestations = 7,
}

/// A named reviewer: who named them and when.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reviewer {
    pub reviewer: Address,
    pub added_by: Address,
    pub added_at: u64,
    pub added_ledger: u32,
}

/// A reviewer's signed acceptance of one anchored version.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    pub version: u32,
    pub reviewer: Address,
    pub note_hash: BytesN<32>,
    /// The registry's content hash for `version`, when it was the current
    /// version at signing; None for an older version, since the registry
    /// keeps only the latest hash.
    pub content_hash: Option<BytesN<32>>,
    pub ledger: u32,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// The DoqtriRegistry contract id (instance storage).
    Registry,
    /// doc_id -> Vec<Reviewer>, at most `MAX_REVIEWERS`.
    Reviewers(String),
    /// (doc_id, version, reviewer) -> Attestation, written once.
    Attestation(String, u32, Address),
    /// (doc_id, version) -> Vec<Address> of reviewers who attested it, in
    /// signing order, at most `MAX_ATTESTATIONS_PER_VERSION`.
    VersionAttestors(String, u32),
}

/// The one registry function this contract calls. Declaring only this read
/// means no writing registry function is reachable from this code. The
/// document comes back as a plain map, so a registry upgrade that adds
/// fields to it can't break the decoding.
#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn get_document(env: Env, doc_id: String) -> Result<Map<Symbol, Val>, soroban_sdk::Error>;
}

/// Registry contract error for a missing document.
const REGISTRY_DOCUMENT_NOT_FOUND: u32 = 2;

/// Most reviewers one document lists, so its entry stays small.
pub const MAX_REVIEWERS: u32 = 20;

/// Most attestations one version holds, so `get_attestations` stays one
/// bounded call. Reviewers can be removed and others named, so the reviewer
/// cap alone doesn't bound it.
pub const MAX_ATTESTATIONS_PER_VERSION: u32 = 50;

const DAY_IN_LEDGERS: u32 = 17280;
const TTL_THRESHOLD: u32 = DAY_IN_LEDGERS * 30;
const TTL_EXTEND: u32 = DAY_IN_LEDGERS * 90;

const TOPIC: Symbol = symbol_short!("signoff");

#[contract]
pub struct DoqtriSignoff;

/// The fields of the registry's `Document` this contract reads.
struct Document {
    owner: Address,
    version: u32,
    content_hash: Option<BytesN<32>>,
}

fn document(env: &Env, doc_id: &String) -> Result<Document, Error> {
    let registry: Address = env
        .storage()
        .instance()
        .get(&DataKey::Registry)
        .expect("registry is set by the constructor");
    let doc = match RegistryClient::new(env, &registry).try_get_document(doc_id) {
        Ok(Ok(doc)) => doc,
        Err(Ok(e)) if e == soroban_sdk::Error::from_contract_error(REGISTRY_DOCUMENT_NOT_FOUND) => {
            return Err(Error::DocumentNotFound)
        }
        // Any other registry failure is unexpected; abort rather than guess.
        _ => panic!("registry get_document failed"),
    };
    let field = |name: &str| -> Option<Val> { doc.get(Symbol::new(env, name)) };
    let required = |name: &str| field(name).expect("registry document lacks a field");
    Ok(Document {
        owner: Address::try_from_val(env, &required("owner")).expect("owner is an address"),
        version: u32::try_from_val(env, &required("version")).expect("version is a u32"),
        content_hash: field("content_hash").and_then(|v| BytesN::try_from_val(env, &v).ok()),
    })
}

/// Every write keeps the written entry and the contract instance alive.
fn persist<V: soroban_sdk::IntoVal<Env, Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn reviewers(env: &Env, doc_id: &String) -> Vec<Reviewer> {
    env.storage()
        .persistent()
        .get(&DataKey::Reviewers(doc_id.clone()))
        .unwrap_or_else(|| Vec::new(env))
}

fn position(list: &Vec<Reviewer>, who: &Address) -> Option<u32> {
    list.iter()
        .position(|r| r.reviewer == *who)
        .map(|i| i as u32)
}

#[contractimpl]
impl DoqtriSignoff {
    /// Binds this contract to one DoqtriRegistry, for good.
    pub fn __constructor(env: Env, registry: Address) {
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// The registry this contract reads.
    pub fn registry(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Registry)
            .expect("registry is set by the constructor")
    }

    /// Names a reviewer. Signed by the owner `get_document` returns (for a
    /// workspace document, the workspace's owner).
    pub fn add_reviewer(env: Env, doc_id: String, reviewer: Address) -> Result<(), Error> {
        let owner = document(&env, &doc_id)?.owner;
        owner.require_auth();
        let mut list = reviewers(&env, &doc_id);
        if position(&list, &reviewer).is_some() {
            return Err(Error::ReviewerExists);
        }
        if list.len() >= MAX_REVIEWERS {
            return Err(Error::TooManyReviewers);
        }
        list.push_back(Reviewer {
            reviewer: reviewer.clone(),
            added_by: owner.clone(),
            added_at: env.ledger().timestamp(),
            added_ledger: env.ledger().sequence(),
        });
        persist(&env, &DataKey::Reviewers(doc_id.clone()), &list);
        env.events()
            .publish((TOPIC, symbol_short!("add"), doc_id), (reviewer, owner));
        Ok(())
    }

    /// Takes a reviewer off the list; their past attestations stay.
    pub fn remove_reviewer(env: Env, doc_id: String, reviewer: Address) -> Result<(), Error> {
        let owner = document(&env, &doc_id)?.owner;
        owner.require_auth();
        let mut list = reviewers(&env, &doc_id);
        let i = position(&list, &reviewer).ok_or(Error::NotReviewer)?;
        list.remove(i);
        persist(&env, &DataKey::Reviewers(doc_id.clone()), &list);
        env.events()
            .publish((TOPIC, symbol_short!("remove"), doc_id), (reviewer, owner));
        Ok(())
    }

    /// The document's current reviewers, in the order they were named.
    pub fn get_reviewers(env: Env, doc_id: String) -> Vec<Reviewer> {
        reviewers(&env, &doc_id)
    }

    /// A listed reviewer accepts `version` (1..=the registry's current
    /// version). Write-once per (doc_id, version, reviewer).
    pub fn attest(
        env: Env,
        doc_id: String,
        version: u32,
        reviewer: Address,
        note_hash: BytesN<32>,
    ) -> Result<(), Error> {
        reviewer.require_auth();
        let doc = document(&env, &doc_id)?;
        if version == 0 || version > doc.version {
            return Err(Error::InvalidVersion);
        }
        if position(&reviewers(&env, &doc_id), &reviewer).is_none() {
            return Err(Error::NotReviewer);
        }
        let key = DataKey::Attestation(doc_id.clone(), version, reviewer.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyAttested);
        }
        let index_key = DataKey::VersionAttestors(doc_id.clone(), version);
        let mut attestors: Vec<Address> = env
            .storage()
            .persistent()
            .get(&index_key)
            .unwrap_or_else(|| Vec::new(&env));
        if attestors.len() >= MAX_ATTESTATIONS_PER_VERSION {
            return Err(Error::TooManyAttestations);
        }
        attestors.push_back(reviewer.clone());
        let attestation = Attestation {
            version,
            reviewer: reviewer.clone(),
            note_hash: note_hash.clone(),
            content_hash: if version == doc.version {
                doc.content_hash
            } else {
                None
            },
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        persist(&env, &key, &attestation);
        persist(&env, &index_key, &attestors);
        // The reviewer list was just relied on; keep it alive with its document's sign-offs.
        env.storage().persistent().extend_ttl(
            &DataKey::Reviewers(doc_id.clone()),
            TTL_THRESHOLD,
            TTL_EXTEND,
        );
        env.events().publish(
            (TOPIC, symbol_short!("attest"), doc_id),
            (version, reviewer, note_hash),
        );
        Ok(())
    }

    /// Every attestation on one version of the document, in signing order.
    pub fn get_attestations(env: Env, doc_id: String, version: u32) -> Vec<Attestation> {
        let store = env.storage().persistent();
        let attestors: Vec<Address> = store
            .get(&DataKey::VersionAttestors(doc_id.clone(), version))
            .unwrap_or_else(|| Vec::new(&env));
        let mut out = Vec::new(&env);
        for reviewer in attestors.iter() {
            if let Some(a) = store.get(&DataKey::Attestation(doc_id.clone(), version, reviewer)) {
                out.push_back(a);
            }
        }
        out
    }

    /// One reviewer's attestation of one version, if signed.
    pub fn get_attestation(
        env: Env,
        doc_id: String,
        version: u32,
        reviewer: Address,
    ) -> Option<Attestation> {
        env.storage()
            .persistent()
            .get(&DataKey::Attestation(doc_id, version, reviewer))
    }
}

mod test;
