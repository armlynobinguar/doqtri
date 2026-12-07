/**
 * Auto-generated from doqtri_signoff.wasm via `stellar contract bindings typescript`.
 * Regenerate: cd signoff && stellar contract build, then
 * stellar contract bindings typescript --wasm ../target/wasm32v1-none/release/doqtri_signoff.wasm --output-dir <tmp> --overwrite
 * and refresh this file (same shape as doqtri-market.ts): the spec entries
 * verbatim, the types and the method declarations as generated.
 *
 * DoqtriSignoff (WP-4.8, DOQ-58/59). No networks export: the contract id is
 * NEXT_PUBLIC_SIGNOFF_CONTRACT_ID, read as SIGNOFF_CONTRACT_ID from
 * lib/stellar/config. The testnet deployment is in signoff/DEPLOYMENTS.md.
 */
import { Buffer } from "buffer";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type { Option, u32, u64 } from "@stellar/stellar-sdk/contract";

export const Errors = {
  1: { message: "DocumentNotFound" },
  2: { message: "NotReviewer" },
  3: { message: "ReviewerExists" },
  4: { message: "TooManyReviewers" },
  5: { message: "InvalidVersion" },
  6: { message: "AlreadyAttested" },
  7: { message: "TooManyAttestations" },
};

/** A named reviewer: who named them and when. */
export interface Reviewer {
  added_at: u64;
  added_by: string;
  added_ledger: u32;
  reviewer: string;
}

/** A reviewer's signed acceptance of one anchored version. */
export interface Attestation {
  /** The registry's content hash for `version` when it was current at signing; None for an older version. */
  content_hash: Option<Buffer>;
  ledger: u32;
  note_hash: Buffer;
  reviewer: string;
  timestamp: u64;
  version: u32;
}

export class Client extends ContractClient {
  declare attest: (
    args: { doc_id: string; version: u32; reviewer: string; note_hash: Buffer },
    options?: MethodOptions,
  ) => Promise<AssembledTransaction<Result<void>>>;
  declare registry: (options?: MethodOptions) => Promise<AssembledTransaction<string>>;
  declare add_reviewer: (
    args: { doc_id: string; reviewer: string },
    options?: MethodOptions,
  ) => Promise<AssembledTransaction<Result<void>>>;
  declare get_reviewers: (
    args: { doc_id: string },
    options?: MethodOptions,
  ) => Promise<AssembledTransaction<Array<Reviewer>>>;
  declare get_attestation: (
    args: { doc_id: string; version: u32; reviewer: string },
    options?: MethodOptions,
  ) => Promise<AssembledTransaction<Option<Attestation>>>;
  declare remove_reviewer: (
    args: { doc_id: string; reviewer: string },
    options?: MethodOptions,
  ) => Promise<AssembledTransaction<Result<void>>>;
  declare get_attestations: (
    args: { doc_id: string; version: u32 },
    options?: MethodOptions,
  ) => Promise<AssembledTransaction<Array<Attestation>>>;
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([
        "AAAAAAAAAHVBIGxpc3RlZCByZXZpZXdlciBhY2NlcHRzIGB2ZXJzaW9uYCAoMS4uPXRoZSByZWdpc3RyeSdzIGN1cnJlbnQKdmVyc2lvbikuIFdyaXRlLW9uY2UgcGVyIChkb2NfaWQsIHZlcnNpb24sIHJldmlld2VyKS4AAAAAAAAGYXR0ZXN0AAAAAAAEAAAAAAAAAAZkb2NfaWQAAAAAABAAAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAIcmV2aWV3ZXIAAAATAAAAAAAAAAlub3RlX2hhc2gAAAAAAAPuAAAAIAAAAAEAAAPpAAAD7QAAAAAAAAAD",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABwAAACpUaGUgcmVnaXN0cnkgaGFzIG5vIGRvY3VtZW50IHdpdGggdGhpcyBpZC4AAAAAABBEb2N1bWVudE5vdEZvdW5kAAAAAQAAADNUaGUgYWRkcmVzcyBpcyBub3Qgb24gdGhlIGRvY3VtZW50J3MgcmV2aWV3ZXIgbGlzdC4AAAAAC05vdFJldmlld2VyAAAAAAIAAAA4YGFkZF9yZXZpZXdlcmAgd2FzIGdpdmVuIGFuIGFkZHJlc3MgYWxyZWFkeSBvbiB0aGUgbGlzdC4AAAAOUmV2aWV3ZXJFeGlzdHMAAAAAAAMAAAAzVGhlIGRvY3VtZW50IGFscmVhZHkgaGFzIGBNQVhfUkVWSUVXRVJTYCByZXZpZXdlcnMuAAAAABBUb29NYW55UmV2aWV3ZXJzAAAABAAAAEtgYXR0ZXN0YCB3YXMgZ2l2ZW4gdmVyc2lvbiAwIG9yIGEgdmVyc2lvbiBhYm92ZSB0aGUgcmVnaXN0cnkncyBjdXJyZW50IG9uZS4AAAAADkludmFsaWRWZXJzaW9uAAAAAAAFAAAAPVRoaXMgcmV2aWV3ZXIgYWxyZWFkeSBhdHRlc3RlZCB0aGlzIHZlcnNpb24gb2YgdGhpcyBkb2N1bWVudC4AAAAAAAAPQWxyZWFkeUF0dGVzdGVkAAAAAAYAAABHVGhpcyB2ZXJzaW9uIGFscmVhZHkgaG9sZHMgYE1BWF9BVFRFU1RBVElPTlNfUEVSX1ZFUlNJT05gIGF0dGVzdGF0aW9ucy4AAAAAE1Rvb01hbnlBdHRlc3RhdGlvbnMAAAAABw==",
        "AAAAAAAAACFUaGUgcmVnaXN0cnkgdGhpcyBjb250cmFjdCByZWFkcy4AAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAAAwAAAAAAAAAyVGhlIERvcXRyaVJlZ2lzdHJ5IGNvbnRyYWN0IGlkIChpbnN0YW5jZSBzdG9yYWdlKS4AAAAAAAhSZWdpc3RyeQAAAAEAAAAxZG9jX2lkIC0+IFZlYzxSZXZpZXdlcj4sIGF0IG1vc3QgYE1BWF9SRVZJRVdFUlNgLgAAAAAAAAlSZXZpZXdlcnMAAAAAAAABAAAAEAAAAAEAAAB9KGRvY19pZCwgdmVyc2lvbikgLT4gVmVjPEF0dGVzdGF0aW9uPiwgaW4gc2lnbmluZyBvcmRlciwgYXQgbW9zdApgTUFYX0FUVEVTVEFUSU9OU19QRVJfVkVSU0lPTmA7IGVhY2ggcmVjb3JkIGlzIHdyaXR0ZW4gb25jZS4AAAAAAAAMQXR0ZXN0YXRpb25zAAAAAgAAABAAAAAE",
        "AAAAAQAAACpBIG5hbWVkIHJldmlld2VyOiB3aG8gbmFtZWQgdGhlbSBhbmQgd2hlbi4AAAAAAAAAAAAIUmV2aWV3ZXIAAAAEAAAAAAAAAAhhZGRlZF9hdAAAAAYAAAAAAAAACGFkZGVkX2J5AAAAEwAAAAAAAAAMYWRkZWRfbGVkZ2VyAAAABAAAAAAAAAAIcmV2aWV3ZXIAAAAT",
        "AAAAAAAAAG9OYW1lcyBhIHJldmlld2VyLiBTaWduZWQgYnkgdGhlIG93bmVyIGBnZXRfZG9jdW1lbnRgIHJldHVybnMgKGZvciBhCndvcmtzcGFjZSBkb2N1bWVudCwgdGhlIHdvcmtzcGFjZSdzIG93bmVyKS4AAAAADGFkZF9yZXZpZXdlcgAAAAIAAAAAAAAABmRvY19pZAAAAAAAEAAAAAAAAAAIcmV2aWV3ZXIAAAATAAAAAQAAA+kAAAPtAAAAAAAAAAM=",
        "AAAAAAAAAD9UaGUgZG9jdW1lbnQncyBjdXJyZW50IHJldmlld2VycywgaW4gdGhlIG9yZGVyIHRoZXkgd2VyZSBuYW1lZC4AAAAADWdldF9yZXZpZXdlcnMAAAAAAAABAAAAAAAAAAZkb2NfaWQAAAAAABAAAAABAAAD6gAAB9AAAAAIUmV2aWV3ZXI=",
        "AAAAAAAAADRCaW5kcyB0aGlzIGNvbnRyYWN0IHRvIG9uZSBEb3F0cmlSZWdpc3RyeSwgZm9yIGdvb2QuAAAADV9fY29uc3RydWN0b3IAAAAAAAABAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAA",
        "AAAAAQAAADdBIHJldmlld2VyJ3Mgc2lnbmVkIGFjY2VwdGFuY2Ugb2Ygb25lIGFuY2hvcmVkIHZlcnNpb24uAAAAAAAAAAALQXR0ZXN0YXRpb24AAAAABgAAAKBUaGUgcmVnaXN0cnkncyBjb250ZW50IGhhc2ggZm9yIGB2ZXJzaW9uYCwgd2hlbiBpdCB3YXMgdGhlIGN1cnJlbnQKdmVyc2lvbiBhdCBzaWduaW5nOyBOb25lIGZvciBhbiBvbGRlciB2ZXJzaW9uLCBzaW5jZSB0aGUgcmVnaXN0cnkKa2VlcHMgb25seSB0aGUgbGF0ZXN0IGhhc2guAAAADGNvbnRlbnRfaGFzaAAAA+gAAAPuAAAAIAAAAAAAAAAGbGVkZ2VyAAAAAAAEAAAAAAAAAAlub3RlX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAIcmV2aWV3ZXIAAAATAAAAAAAAAAl0aW1lc3RhbXAAAAAAAAAGAAAAAAAAAAd2ZXJzaW9uAAAAAAQ=",
        "AAAAAAAAADVPbmUgcmV2aWV3ZXIncyBhdHRlc3RhdGlvbiBvZiBvbmUgdmVyc2lvbiwgaWYgc2lnbmVkLgAAAAAAAA9nZXRfYXR0ZXN0YXRpb24AAAAAAwAAAAAAAAAGZG9jX2lkAAAAAAAQAAAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAACHJldmlld2VyAAAAEwAAAAEAAAPoAAAH0AAAAAtBdHRlc3RhdGlvbgA=",
        "AAAAAAAAADxUYWtlcyBhIHJldmlld2VyIG9mZiB0aGUgbGlzdDsgdGhlaXIgcGFzdCBhdHRlc3RhdGlvbnMgc3RheS4AAAAPcmVtb3ZlX3Jldmlld2VyAAAAAAIAAAAAAAAABmRvY19pZAAAAAAAEAAAAAAAAAAIcmV2aWV3ZXIAAAATAAAAAQAAA+kAAAPtAAAAAAAAAAM=",
        "AAAAAAAAAENFdmVyeSBhdHRlc3RhdGlvbiBvbiBvbmUgdmVyc2lvbiBvZiB0aGUgZG9jdW1lbnQsIGluIHNpZ25pbmcgb3JkZXIuAAAAABBnZXRfYXR0ZXN0YXRpb25zAAAAAgAAAAAAAAAGZG9jX2lkAAAAAAAQAAAAAAAAAAd2ZXJzaW9uAAAAAAQAAAABAAAD6gAAB9AAAAALQXR0ZXN0YXRpb24A",
      ]),
      options,
    );
  }
  public readonly fromJSON = {
    attest: this.txFromJSON<Result<void>>,
    registry: this.txFromJSON<string>,
    add_reviewer: this.txFromJSON<Result<void>>,
    get_reviewers: this.txFromJSON<Array<Reviewer>>,
    get_attestation: this.txFromJSON<Option<Attestation>>,
    remove_reviewer: this.txFromJSON<Result<void>>,
    get_attestations: this.txFromJSON<Array<Attestation>>,
  };
}

export { Buffer };
