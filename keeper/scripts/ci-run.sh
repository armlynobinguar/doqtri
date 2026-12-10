#!/usr/bin/env bash
# One scheduled or manual keeper run (.github/workflows/keeper.yml, DOQ-77).
#
# Inputs (environment):
#   NETWORK                testnet | mainnet
#   MODE                   extend | dry-run | inspect
#   MAX_FEE_XLM            per-run fee cap
#   KEEPER_SECRET          operator key; without it an extend becomes a dry run
#   KEEPER_MAINNET_ENABLED must be "true" for NETWORK=mainnet
#   KEEPER_RPC_URL         required on mainnet; optional on testnet
#   KEEPER_APP_URL, KEEPER_APP_TOKEN   record the run in the app (optional)
#   KEEPER_DAILY_CAP_XLM   rolling 24-hour cap, read from the app's run log (optional)
#   REPORT                 where to write the JSON report (default report.json)
#   GITHUB_STEP_SUMMARY    set by Actions: the Markdown summary is appended there
#
# Exits with the keeper's code: 0 done, 1 failed or capped, 2 configuration,
# 3 archived entries, 4 entries near expiry left unextended.
set -uo pipefail
cd "$(dirname "$0")/.."

note() { echo "::$1::$2"; }
args=()

case "${NETWORK:-testnet}" in
  testnet) ;;
  mainnet)
    if [[ "${KEEPER_MAINNET_ENABLED:-}" != "true" ]]; then
      note error "mainnet is off: set the repository variable KEEPER_MAINNET_ENABLED=true to run it"
      exit 2
    fi
    if [[ -z "${KEEPER_RPC_URL:-}" ]]; then
      note error "mainnet needs the KEEPER_MAINNET_RPC_URL secret"
      exit 2
    fi
    args+=(--network-passphrase "Public Global Stellar Network ; September 2015" --allow-mainnet)
    ;;
  *)
    note error "unknown network ${NETWORK}"
    exit 2
    ;;
esac

mode="${MODE:-extend}"
if [[ "$mode" == "extend" && -z "${KEEPER_SECRET:-}" ]]; then
  note warning "no keeper key for ${NETWORK}: running a dry run instead; nothing is extended"
  mode=dry-run
fi
case "$mode" in
  extend) cmd=(extend) ;;
  dry-run) cmd=(extend --dry-run) ;;
  inspect) cmd=(inspect) ;;
  *)
    note error "unknown mode ${mode}"
    exit 2
    ;;
esac

if [[ -z "${KEEPER_APP_URL:-}" || -z "${KEEPER_APP_TOKEN:-}" ]]; then
  note warning "KEEPER_APP_URL or KEEPER_APP_TOKEN is unset: this run is not recorded on the ops dashboard and no daily cap applies"
  unset KEEPER_APP_URL KEEPER_DAILY_CAP_XLM
fi
[[ -z "${KEEPER_RPC_URL:-}" ]] && unset KEEPER_RPC_URL
[[ -z "${KEEPER_DAILY_CAP_XLM:-}" ]] && unset KEEPER_DAILY_CAP_XLM

summary=()
[[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && summary=(--summary-md "$GITHUB_STEP_SUMMARY")

node bin/doqtri-keeper.mjs "${cmd[@]}" "${args[@]}" \
  --max-fee-xlm "${MAX_FEE_XLM:-25}" \
  --json "${REPORT:-report.json}" \
  "${summary[@]}"
code=$?

case $code in
  0) ;;
  1) note error "the keeper run failed, hit the fee cap or left a transaction unconfirmed: see the summary and report" ;;
  2) note error "the keeper refused its configuration" ;;
  3) note error "archived entries found: restore them by hand (docs/sprint-2/keeper.md, restore)" ;;
  4) note error "entries close to expiry were not extended: see Needs attention in the summary" ;;
  *) note error "the keeper exited ${code}" ;;
esac
exit $code
