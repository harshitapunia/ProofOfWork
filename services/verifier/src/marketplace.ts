import { PublicKey } from "@solana/web3.js";
import type { LifecycleStore } from "@proofwork/lifecycle";
import { APPLICATION_API_VERSION } from "./application-api-contracts.js";
import { WalletAuthError } from "./wallet-sessions.js";
import { prepareWorkflow } from "./workflow-preparation.js";

function requireFields(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(keys.sort())) throw new WalletAuthError("invalid_request", 400);
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new WalletAuthError("invalid_request", 400);
  return value.trim();
}

function publicKey(value: unknown): string {
  const candidate = text(value, 44);
  try { if (new PublicKey(candidate).toBase58() === candidate) return candidate; } catch { /* Reject malformed keys. */ }
  throw new WalletAuthError("invalid_request", 400);
}

export function marketplaceAction(store: LifecycleStore, action: string, input: unknown, wallet: string) {
  const extra = action === "publish" ? ["terms", "organization", "skills", "requirements"]
    : action === "apply" ? ["listing"] : action === "accept" ? ["listing", "student"] : [];
  const value = requireFields(input, ["apiVersion", "cluster", ...extra]);
  if (value.apiVersion !== APPLICATION_API_VERSION || value.cluster !== "devnet") throw new WalletAuthError("invalid_request", 400);
  const now = Math.floor(Date.now() / 1000);
  let updated = true;
  if (action === "publish") {
    const terms = requireFields(value.terms, ["title", "note", "verifier", "internshipId", "milestoneId",
      "rewardAmountRaw", "assignBy", "submitBy", "owner", "repository", "manifest"]);
    const plan = prepareWorkflow({ apiVersion: APPLICATION_API_VERSION, cluster: "devnet", action: "organization",
      terms: { ...terms, sponsor: wallet, student: "" } }, wallet, BigInt(now));
    if (BigInt(plan.terms.submitBy) > 8640000000000n) throw new WalletAuthError("invalid_deadlines", 400);
    const { sponsor, student: _unassigned, ...listingTerms } = plan.terms;
    updated = store.marketplace.publish({
      address: plan.milestone, sponsor, terms: listingTerms,
      organization: text(value.organization, 120), skills: text(value.skills, 300), requirements: text(value.requirements, 800),
    });
  } else if (action === "apply") {
    updated = store.marketplace.apply(publicKey(value.listing), wallet, now);
  } else if (action === "accept") {
    updated = store.marketplace.accept(publicKey(value.listing), wallet, publicKey(value.student), now);
  }
  if (!updated) throw new WalletAuthError("marketplace_conflict", 409);
  return { kind: "marketplace" as const, listings: store.marketplace.list(wallet, now) };
}
