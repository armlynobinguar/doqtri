/**
 * DoqtriSignoff smoke test on testnet (WP-4.8, DOQ-59): free simulations
 * through the generated bindings, nothing signed or sent. Opt-in, since it
 * needs the network:
 *
 *   SIGNOFF_SMOKE=1 NEXT_PUBLIC_SIGNOFF_CONTRACT_ID=<id from signoff/DEPLOYMENTS.md> \
 *     npx vitest run lib/signoff.testnet.test.ts
 */
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { Client } from "./bindings/doqtri-signoff";
import { CONTRACT_ID, NETWORK_PASSPHRASE, RPC_URL, SIGNOFF_CONTRACT_ID } from "./stellar/config";

it.skipIf(process.env.SIGNOFF_SMOKE !== "1")("get_reviewers on an unknown doc is empty", async () => {
  if (!SIGNOFF_CONTRACT_ID) throw new Error("set NEXT_PUBLIC_SIGNOFF_CONTRACT_ID to the deployed contract");
  const client = new Client({ contractId: SIGNOFF_CONTRACT_ID, networkPassphrase: NETWORK_PASSPHRASE, rpcUrl: RPC_URL });

  const docId = randomUUID();
  const reviewers = (await client.get_reviewers({ doc_id: docId })).result;
  const registry = (await client.registry()).result;
  console.log(`DoqtriSignoff ${SIGNOFF_CONTRACT_ID}: get_reviewers(${docId}) = ${JSON.stringify(reviewers)}, registry() = ${registry}`);

  expect(reviewers).toEqual([]);
  expect(registry).toBe(CONTRACT_ID);
});
