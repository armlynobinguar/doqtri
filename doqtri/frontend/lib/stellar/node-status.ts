/**
 * The ledger's record of many nodes at once (WP-1.7).
 *
 * `get_node` is one simulation per node. A view of what is late needs every
 * planned node's status, so this reads the registry's storage entries
 * directly, many per request, as anchored.ts does for documents. Read-only,
 * for showing: what is about to be signed is still planned from readNode().
 *
 * An entry the network has archived is not returned, so a long-dormant
 * status reads as none.
 */
import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACT_ID, RPC_URL } from "@/lib/stellar/config";
import type { ChainNode } from "@/lib/stellar/contract-client";
import { NODE_STATUSES, type NodeStatus } from "@/lib/stellar/types";

export type NodeRef = { docId: string; nodeId: string };

/** How a node is named in the returned map. */
export const nodeKey = ({ docId, nodeId }: NodeRef) => `${docId}/${nodeId}`;

/** The contract's `DataKey::Node(doc_id, node_id)`. */
export function nodeLedgerKey({ docId, nodeId }: NodeRef, contractId: string = CONTRACT_ID): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Node"), xdr.ScVal.scvString(docId), xdr.ScVal.scvString(nodeId)]),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

/** One storage entry as the node it is about; null when it isn't a node's record. */
export function decodeNodeEntry(key: xdr.ScVal, value: xdr.ScVal): { ref: NodeRef; node: ChainNode } | null {
  try {
    const [kind, docId, nodeId] = scValToNative(key) as unknown[];
    const record = scValToNative(value) as { status?: unknown; tool?: unknown; artifact_ref?: unknown; updated_at?: unknown };
    // A contract enum's unit variant is a vector of its name.
    const status = (Array.isArray(record.status) ? record.status[0] : record.status) as NodeStatus;
    if (kind !== "Node" || typeof docId !== "string" || typeof nodeId !== "string" || !NODE_STATUSES.includes(status)) return null;
    return {
      ref: { docId, nodeId },
      node: { status, tool: String(record.tool ?? ""), artifactRef: String(record.artifact_ref ?? ""), updatedAt: Number(record.updated_at) },
    };
  } catch {
    return null;
  }
}

/** Keys per request, as for documents (anchored.ts). */
const CHUNK = 50;

/** The nodes that have a record, by nodeKey(). Throws if the RPC is unreachable. */
export async function readNodes(refs: readonly NodeRef[]): Promise<Map<string, ChainNode>> {
  const found = new Map<string, ChainNode>();
  const unique = [...new Map(refs.map((ref) => [nodeKey(ref), ref])).values()];
  if (unique.length === 0) return found;
  const server = new rpc.Server(RPC_URL);
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { entries } = await server.getLedgerEntries(...unique.slice(i, i + CHUNK).map((ref) => nodeLedgerKey(ref)));
    for (const entry of entries) {
      const data = entry.val.contractData();
      const decoded = decodeNodeEntry(data.key(), data.val());
      if (decoded) found.set(nodeKey(decoded.ref), decoded.node);
    }
  }
  return found;
}
