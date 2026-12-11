# Trust Ledger — v3 Product Plan

Goal: Turn Trust Ledger from an on-chain escrow + AI dispute PoC into a complete, zero-friction product with a clear 10-second pitch:
**"Create a milestone escrow link, verify delivery with multi-format proof + optional GitHub diff review, and build portable on-chain reputation."**

---

## Core v3 Priorities

### 1. Client-First Frictionless Escrow (Shareable Contract Links)
- **No upfront wallet required:** A client can create and fund an escrow contract (milestones, acceptance criteria, amount, SOL/USDC) without knowing or pasting the freelancer's 44-character Solana address.
- **One-link onboarding:** Creating a contract generates a shareable invite/contract link (`/contract/[pda]`) that the client drops into Telegram, Discord, X, or email.
- **Instant freelancer acceptance:** The freelancer opens the link, connects any wallet, reviews the terms, and clicks **Accept & Start Work**—no prior profile registration required.
- *(Optional convenience)* Clients can still pick a known/repeat freelancer directly if they already have their profile or wallet.

### 2. Multi-Format Proof & Neutral AI Mediation
- **Beyond GitHub-only:** Deliverables accept any verifiable proof link (live deployment URL, Loom, Figma, docs, or GitHub PR/commit) plus a short delivery summary.
- **GitHub diff inspection as a bonus superpower:** When a public GitHub repo, commit, or PR is attached, the Arbiter fetches diffs and modified files (with improved GitHub API handling) to cross-check against milestone scope.
- **Structured paper trail:** Upfront acceptance criteria per milestone + mandatory concrete rejection rationale tied to those criteria (`Scope` → `Submitted Proof` → `Rejection Reason`).
- **Honest AI Arbiter positioning:** The Arbiter acts as a **Neutral Mediator**, not an autonomous courtroom judge. It summarizes the evidence and recommends `release`, `refund`, or `split` so both parties have a neutral anchor to settle on-chain via `resolve_dispute`.
- **Fair reputation:** Simply opening a dispute does not penalize a party's reputation.

### 3. Freelancer Profiles as Portable Reputation (Not a Gatekeeper)
- **Zero-hoop payouts:** Creating an on-chain profile (`/profile/create`) is optional branding—never a prerequisite to accept a contract or get paid.
- **Shareable trust page:** `/profile/[wallet]` serves as a public, portable resume link (display name, `✓ Verified builder` soulbound badge, completed milestones, earned volume) that freelancers can drop in their X bio, GitHub README, or client DMs.
- **Clearer Home CTA:** Update the home page freelancer entry point from a dead-end registration form to **"My Reputation"** (view/share `/profile/[wallet]`, claim a display name if unset).

---

## Explicitly Deferred / Out of Scope for v3
- **Two-sided freelance marketplace / job board:** Deferred to avoid cold-start friction and moderation overhead until direct-client escrow has traction.
- **Open-source GitHub issue bounties:** Skipped—1-to-many competitive PR bounties are a different product lifecycle and would dilute the core 1-to-1 contracting pitch.
