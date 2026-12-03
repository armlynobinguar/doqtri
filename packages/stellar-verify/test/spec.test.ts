// src/spec.ts must stay a verbatim copy of the generated bindings' specs.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { REGISTRY_SPEC, SIGNOFF_SPEC } from "../src/spec.ts";

const bindings = (name: string) => new URL(`../../../doqtri/frontend/lib/bindings/${name}`, import.meta.url);
const skip = existsSync(bindings("doqtri-registry.ts")) ? false : "needs the repository checkout";

function entries(name: string): string[] {
  const text = readFileSync(bindings(name), "utf8");
  return [...text.slice(text.indexOf("new ContractSpec([")).matchAll(/"(AAAA[A-Za-z0-9+/=]+)"/g)].map((m) => m[1]!);
}

test("the specs match doqtri/frontend/lib/bindings", { skip }, () => {
  assert.deepEqual(REGISTRY_SPEC, entries("doqtri-registry.ts"));
  assert.deepEqual(SIGNOFF_SPEC, entries("doqtri-signoff.ts"));
});
