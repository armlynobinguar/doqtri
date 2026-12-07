#!/usr/bin/env node
// npx @usedoqtri/stellar-verify file | document | bundle | attestation
//
// JSON on stdout, always: the result, or { "result": "error", "error": { code, message } }.
// Exit codes: 0 match, 1 mismatch, 2 usage error or refused input, 3 unavailable,
// 4 an unexpected internal error (a bug: please report it).

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { DEFAULT_NETWORK, NETWORKS, VerifyError, type VerifyOptions } from "./chain.ts";
import { verifyAttestation, verifyBundle, verifyDocument, verifyFile, type Outcome } from "./verify.ts";

export const EXIT = { MATCH: 0, MISMATCH: 1, USAGE: 2, UNAVAILABLE: 3, INTERNAL: 4 } as const;

const testnet = NETWORKS[DEFAULT_NETWORK]!;

const USAGE = `@usedoqtri/stellar-verify: check Doqtri records on Stellar without trusting Doqtri

Usage:
  doqtri-verify file <path> <docId>
  doqtri-verify document <docId> [--hash <sha256>] [--version <n>]
  doqtri-verify bundle <bundle.json> [--file <path>]
  doqtri-verify attestation <docId> <version> <reviewer G... or C...>

  file         Does the file hash to the document's current anchored SHA-256?
  document     Is the document anchored (at this hash / version)?
  bundle       Check an export bundle from a Doqtri audit page: its network and
               contracts must be the trusted ones; its hash and version are
               checked against the registry, its transaction against RPC.
               --file also checks that the file hashes to the bundle's SHA-256.
  attestation  Has the reviewer signed a DoqtriSignoff attestation of the version?

Options:
  --network testnet           The only network with Doqtri deployments (default).
  --rpc-url <url>             Soroban RPC (default: ${testnet.rpcUrl}).
  --registry <C...>           Trust this DoqtriRegistry (default: ${testnet.registry}).
  --signoff <C...>            Trust this DoqtriSignoff (default: ${testnet.signoff}).
  --network-passphrase <p>    Trust this network instead; the RPC must serve it.
  -h, --help                  This text.

Output is JSON on stdout: "result" is match, mismatch or unavailable, and
"reasons" says why. Exit codes: 0 match, 1 mismatch, 2 usage error or refused
input (a bundle for another network or contract), 3 unavailable (RPC down, an
archived entry, or a transaction older than the RPC keeps, about 7 days),
4 an unexpected internal error (a bug in doqtri-verify).
`;

class UsageError extends Error {}

function print(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

function exitFor(result: Outcome): number {
  return result === "match" ? EXIT.MATCH : result === "mismatch" ? EXIT.MISMATCH : EXIT.UNAVAILABLE;
}

function wholeNumber(v: string | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) throw new UsageError(`${name} must be a whole number`);
  return Number(v);
}

export async function run(argv: string[]): Promise<number> {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        network: { type: "string" },
        "network-passphrase": { type: "string" },
        "rpc-url": { type: "string" },
        registry: { type: "string" },
        signoff: { type: "string" },
        hash: { type: "string" },
        version: { type: "string" },
        file: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (e) {
    return fail(new UsageError(e instanceof Error ? e.message : String(e)));
  }
  if (values.help) {
    process.stderr.write(USAGE);
    return EXIT.MATCH;
  }

  const [command, ...args] = positionals;
  const opt = (key: string) => values[key] as string | undefined;
  try {
    const rpcUrl = opt("rpc-url");
    if (rpcUrl?.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(rpcUrl)) {
      process.stderr.write(`doqtri-verify: warning: ${rpcUrl} is plain HTTP; anyone on the path can change what it answers\n`);
    }
    const options: VerifyOptions = {};
    for (const [flag, key] of [
      ["network", "network"],
      ["network-passphrase", "networkPassphrase"],
      ["rpc-url", "rpcUrl"],
      ["registry", "registry"],
      ["signoff", "signoff"],
    ] as const) {
      const v = opt(flag);
      if (v !== undefined) options[key] = v;
    }
    const arity = (n: number, shape: string) => {
      if (args.length !== n) throw new UsageError(`usage: doqtri-verify ${command} ${shape}`);
    };

    let r: { result: Outcome; reasons: string[] };
    switch (command) {
      case "file":
        arity(2, "<path> <docId>");
        r = await verifyFile(args[0]!, args[1]!, options);
        break;
      case "document": {
        arity(1, "<docId> [--hash <sha256>] [--version <n>]");
        const version = wholeNumber(opt("version"), "--version");
        const sha256 = opt("hash");
        if (sha256 !== undefined && !/^[0-9a-fA-F]{64}$/.test(sha256)) throw new UsageError("--hash must be 64 hex characters");
        r = await verifyDocument(args[0]!, {
          ...options,
          expected: { ...(sha256 !== undefined ? { sha256 } : {}), ...(version !== undefined ? { version } : {}) },
        });
        break;
      }
      case "bundle": {
        arity(1, "<bundle.json> [--file <path>]");
        let text: string;
        try {
          text = readFileSync(args[0]!, "utf8");
        } catch (e) {
          throw new UsageError(`cannot read ${args[0]}: ${e instanceof Error ? e.message : String(e)}`);
        }
        const file = opt("file");
        r = await verifyBundle(text, { ...options, ...(file !== undefined ? { file } : {}) });
        break;
      }
      case "attestation":
        arity(3, "<docId> <version> <reviewer>");
        r = await verifyAttestation(args[0]!, wholeNumber(args[1], "version")!, args[2]!, options);
        break;
      case undefined:
        throw new UsageError("name a command: file, document, bundle or attestation (--help for usage)");
      default:
        throw new UsageError(`unknown command ${JSON.stringify(command)}: use file, document, bundle or attestation`);
    }
    const { result, reasons, ...rest } = r;
    print({ result, reasons, ...rest });
    return exitFor(result);
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown): number {
  const code = e instanceof VerifyError ? e.code : e instanceof UsageError ? "USAGE" : "INTERNAL";
  const message = e instanceof Error ? e.message : String(e);
  print({ result: "error", error: { code, message } });
  process.stderr.write(`doqtri-verify: ${message}\n`);
  // Refusals and usage errors are the caller's to fix; anything else is unexpected.
  return code === "INTERNAL" ? EXIT.INTERNAL : EXIT.USAGE;
}

run(process.argv.slice(2)).then((code) => {
  // Exit once stdout is flushed, without waiting on idle RPC sockets.
  process.stdout.write("", () => process.exit(code));
});
