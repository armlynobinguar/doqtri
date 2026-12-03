// Reads DoqtriRegistry and DoqtriSignoff through Soroban RPC. Contract reads
// are simulations: nothing is signed or sent, so no key and no fee are needed.

import {
  Account,
  Address,
  Contract,
  FeeBumpTransaction,
  StrKey,
  TransactionBuilder,
  contract,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import { REGISTRY_SPEC, SIGNOFF_SPEC } from "./spec.ts";

/** The contracts and RPC one network's checks use. */
export interface NetworkConfig {
  passphrase: string;
  rpcUrl: string;
  /** DoqtriRegistry. */
  registry: string;
  /** DoqtriSignoff. */
  signoff: string;
  /**
   * Doqtri's FeeForwarder: user-paid writes reach the registry through its
   * `forward`. Only this forwarder's calls are read as registry writes.
   */
  forwarder: string | null;
}

/**
 * The networks the verifier knows. Only testnet has Doqtri deployments
 * (doqtri/frontend/lib/stellar/config.ts, signoff/DEPLOYMENTS.md,
 * doqtri/frontend/lib/stellar/smart-wallet-config.ts).
 */
export const NETWORKS: Readonly<Record<string, NetworkConfig>> = {
  testnet: {
    passphrase: "Test SDF Network ; September 2015",
    rpcUrl: "https://soroban-testnet.stellar.org",
    registry: "CCCIDUCFQMTMAGESMPTB3MFW4TURS62ORSZNICFOE6MNQZO3MI7F6QRJ",
    signoff: "CATXDMFVPBZHFGOKVTHUQSXAMFNC4LNRGI7UD4F5SNBMPWR4LR27V6CD",
    forwarder: "CCBBXJSS7DUT34QDJOMZLAYMYOT4Q73NUSY573G4STXFUBSYXDKUBUHV",
  },
};

export const DEFAULT_NETWORK = "testnet";

/** DoqtriRegistry's error codes (contract/src/lib.rs). */
export const REGISTRY_DOCUMENT_NOT_FOUND = 2;

export type VerifyErrorCode =
  /** The input is malformed: a bad document id, version, address or bundle. */
  | "BAD_INPUT"
  /** The bundle or the RPC is for a network other than the configured one. */
  | "WRONG_NETWORK"
  /** The bundle names a contract other than the configured one. */
  | "WRONG_CONTRACT";

/**
 * Thrown when a check is refused: bad input, or a bundle or RPC for another
 * network or contract. A check that runs always comes back as a result:
 * `match`, `mismatch` or `unavailable`.
 */
export class VerifyError extends Error {
  readonly code: VerifyErrorCode;
  constructor(code: VerifyErrorCode, message: string) {
    super(message);
    this.name = "VerifyError";
    this.code = code;
  }
}

/** Raised inside a check when RPC can't answer; the check reports `unavailable`. */
export class Unavailable extends Error {
  override name = "Unavailable";
}

/** The RPC calls the verifier makes. `rpc.Server` satisfies it. */
export type RpcLike = Pick<rpc.Server, "getNetwork" | "simulateTransaction" | "getTransaction">;

export interface VerifyOptions {
  /** A known network's name. Default "testnet". */
  network?: string;
  /** Override the network passphrase. The RPC must serve this network. */
  networkPassphrase?: string;
  /** Soroban RPC endpoint. Defaults to the network's public RPC. */
  rpcUrl?: string;
  /** Trust this DoqtriRegistry instead of the network's. */
  registry?: string;
  /** Trust this DoqtriSignoff instead of the network's. */
  signoff?: string;
  /** Use this RPC client instead of building one from `rpcUrl`. */
  server?: RpcLike;
}

/** The all-zero account simulations run from. It needs no funds and no key. */
const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const registrySpec = new contract.Spec([...REGISTRY_SPEC]);
const signoffSpec = new contract.Spec([...SIGNOFF_SPEC]);

/** A contract read: the decoded value, or the contract error code it was refused with. */
export type ReadResult = { ok: true; value: unknown } | { ok: false; code: number };

export class Chain {
  readonly config: NetworkConfig;
  private readonly server: RpcLike;
  private checked?: Promise<void>;

  constructor(options: VerifyOptions = {}) {
    const name = options.network ?? DEFAULT_NETWORK;
    const known = NETWORKS[name];
    if (!known) {
      throw new VerifyError("WRONG_NETWORK", `unknown network ${JSON.stringify(name)}; known: ${Object.keys(NETWORKS).join(", ")}`);
    }
    for (const key of ["registry", "signoff"] as const) {
      const id = options[key];
      if (id !== undefined && !StrKey.isValidContract(id)) {
        throw new VerifyError("BAD_INPUT", `${key}: not a contract id: ${JSON.stringify(id)}`);
      }
    }
    const passphrase = options.networkPassphrase ?? known.passphrase;
    const registry = options.registry ?? known.registry;
    this.config = {
      passphrase,
      rpcUrl: options.rpcUrl ?? known.rpcUrl,
      registry,
      signoff: options.signoff ?? known.signoff,
      // A forwarder belongs to its network's registry; another registry's writes are read direct only.
      forwarder: registry === known.registry && passphrase === known.passphrase ? known.forwarder : null,
    };
    const url = this.config.rpcUrl;
    this.server = options.server ?? new rpc.Server(url, { allowHttp: url.startsWith("http://") });
  }

  /** Once per Chain: the RPC must serve the configured network. */
  checkNetwork(): Promise<void> {
    this.checked ??= (async () => {
      let passphrase: string;
      try {
        passphrase = (await this.server.getNetwork()).passphrase;
      } catch (e) {
        throw new Unavailable(`RPC ${this.config.rpcUrl} did not answer getNetwork: ${message(e)}`);
      }
      if (passphrase !== this.config.passphrase) {
        throw new VerifyError(
          "WRONG_NETWORK",
          `the RPC serves ${JSON.stringify(passphrase)}, not the configured ${JSON.stringify(this.config.passphrase)}`,
        );
      }
    })();
    return this.checked;
  }

  readRegistry(method: string, args: Record<string, unknown>): Promise<ReadResult> {
    return this.read(this.config.registry, registrySpec, method, args);
  }

  readSignoff(method: string, args: Record<string, unknown>): Promise<ReadResult> {
    return this.read(this.config.signoff, signoffSpec, method, args);
  }

  private async read(contractId: string, spec: contract.Spec, method: string, args: Record<string, unknown>): Promise<ReadResult> {
    await this.checkNetwork();
    const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: "100", networkPassphrase: this.config.passphrase })
      .addOperation(new Contract(contractId).call(method, ...spec.funcArgsToScVals(method, args)))
      .setTimeout(0)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.server.simulateTransaction(tx);
    } catch (e) {
      throw new Unavailable(`${method}: RPC simulation failed: ${message(e)}`);
    }
    if (rpc.Api.isSimulationError(sim)) {
      const m = /Error\(Contract, #(\d+)\)/.exec(sim.error);
      if (m) return { ok: false, code: Number(m[1]) };
      if (/archived/i.test(sim.error)) throw new Unavailable(`${method}: a ledger entry it reads is archived; restore it and retry`);
      throw new Unavailable(`${method}: ${firstLine(sim.error)}`);
    }
    // An archived entry makes the simulation ask for a restore first.
    if (rpc.Api.isSimulationRestore(sim)) {
      throw new Unavailable(`${method}: a ledger entry it reads is archived; restore it (e.g. with doqtri-keeper) and retry`);
    }
    const retval = sim.result?.retval;
    if (!retval) throw new Unavailable(`${method}: simulation returned no result`);
    const value = spec.funcResToNative(method, retval) as unknown;
    // Result<T> decodes to Ok/Err; a contract error already returned above.
    return { ok: true, value: value instanceof contract.Ok ? value.unwrap() : value };
  }

  async getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse> {
    await this.checkNetwork();
    try {
      return await this.server.getTransaction(hash);
    } catch (e) {
      throw new Unavailable(`getTransaction ${hash}: ${message(e)}`);
    }
  }
}

/** A registry call that sets a document's hash and returns its version. */
export interface VersionWrite {
  fn: string;
  docId: string;
  sha256: string;
  forwarded: boolean;
}

/** [doc_id index, hash index] of each registry function that anchors a hash. */
const VERSION_WRITES: Readonly<Record<string, [number, number]>> = {
  register_document: [1, 2],
  update_document: [0, 1],
  update_document_as: [1, 2],
  anchor: [1, 2],
  anchor_as: [1, 2],
};

/**
 * The registry write a transaction envelope makes, called directly or through
 * the configured FeeForwarder's `forward`; null when it makes none.
 */
export function versionWrite(envelopeXdr: xdr.TransactionEnvelope, config: NetworkConfig): VersionWrite | null {
  let tx = TransactionBuilder.fromXDR(envelopeXdr, config.passphrase);
  if (tx instanceof FeeBumpTransaction) tx = tx.innerTransaction;
  for (const op of tx.operations) {
    if (op.type !== "invokeHostFunction") continue;
    const fnBody = op.func;
    if (fnBody.switch() !== xdr.HostFunctionType.hostFunctionTypeInvokeContract()) continue;
    const call = fnBody.invokeContract();
    const target = Address.fromScAddress(call.contractAddress()).toString();
    let fn = call.functionName().toString();
    let args = call.args();
    let forwarded = false;
    if (target !== config.registry) {
      // forward(fee_token, fee_amount, max_fee_amount, expiration_ledger, target, target_fn, target_args, user, relayer)
      if (target !== config.forwarder || fn !== "forward" || args.length < 7) continue;
      if (Address.fromScVal(args[4]!).toString() !== config.registry) continue;
      fn = String(scValToNative(args[5]!));
      args = args[6]!.vec() ?? [];
      forwarded = true;
    }
    const at = VERSION_WRITES[fn];
    if (!at) continue;
    const docId = args[at[0]];
    const hash = args[at[1]];
    if (!docId || !hash || hash.switch() !== xdr.ScValType.scvBytes()) continue;
    return { fn, docId: String(scValToNative(docId)), sha256: Buffer.from(hash.bytes()).toString("hex"), forwarded };
  }
  return null;
}

export function message(e: unknown): string {
  if (e instanceof Error) return e.message;
  const m = (e as { message?: unknown })?.message;
  if (typeof m === "string") return m;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

function firstLine(s: string): string {
  return s.split("\n")[0] ?? s;
}
