# Trust Ledger v3 Implementation Plan

## 1) Scope & Objectives

The Trust Ledger v3 milestone turns the v2 protocol and PoC into a **complete, zero-friction contracting product** with a clean, maintainable codebase:

1. **Client-First Shareable Escrow Links:** Clients can create and fund an escrow without knowing the freelancer's wallet upfront, then share a single `/contract/[pda]` link for the freelancer to review and accept.
2. **Multi-Format Proof & Neutral AI Mediation:** Deliverables support any verifiable proof (live preview URL, Loom, Figma, docs, or GitHub PR/commit) with improved GitHub API diff inspection as an optional bonus, structured rejection rationales, and honest Neutral Mediator positioning.
3. **Portable Reputation Without Gatekeeping:** Freelancer profiles (`/profile/[wallet]`) act as a shareable trust resume rather than a mandatory signup hoop before getting paid.
4. **Test & Codebase Hygiene (Last Phase):** Deduplicate the frontend test suite and split oversized (>300-line) test and UI files into focused <300-line modules without introducing unnecessary complexity.

---

## 2) Step-by-Step Work Plan

### Step 1: Client-First Shareable Escrow Links (`program/` + `/hire` + `/contract/[pda]`)

#### Target Behavior
- A client can create and fund a contract either by selecting a known freelancer **or** leaving the freelancer unassigned to generate a shareable invite link.
- Any freelancer opening an unassigned `/contract/[pda]` link can connect their wallet and click **Accept & Start Work** in one transaction.
- No prior profile registration (`/profile/create`) or manual 44-character pubkey copy-pasting is required.

#### Implementation Steps
1. **Extend Contract State & Instructions (`program/src/`):**
   - Allow `Contract.freelancer` to start unassigned (e.g. `Option<Pubkey>` or sentinel `Pubkey::default()` checked cleanly) when created via `create_contract`.
   - Add `accept_contract` instruction:
     - Verifies the contract is currently unassigned and the signer is not the `client` (preserving self-contract prevention).
     - Assigns `contract.freelancer = ctx.accounts.freelancer.key()`.
   - Guard `submit_milestone`, `approve_milestone`, `reject_milestone`, and `raise_dispute` so they require `contract.freelancer` to be assigned.
2. **Sync IDL & Client Types:**
   - Rebuild Anchor program, sync `idls/trust_ledger.json` and `app/src/idl/trust_ledger.json`, and update `app/src/types/idl.ts`.
3. **Update Contract Creation UI (`app/src/app/hire/page.tsx`):**
   - Default to **"Shareable Invite Link (Recommended)"** mode so the client doesn't need a freelancer wallet to fund escrow.
   - Keep **"Select Known Freelancer"** as a secondary option for repeat hires.
   - Redirect to `/contract/[pda]` with a prominent **Copy Invite Link** banner after funding.
4. **Update Contract Workspace (`app/src/app/contract/[pda]/page.tsx`):**
   - If the contract is unassigned and the connected wallet is not the client, display contract terms and an **"Accept & Start Work"** button calling `acceptContract`.

---

### Step 2: Multi-Format Proof, Better GitHub API Usage & Neutral AI Mediation

#### Target Behavior
- Freelancers can submit any verifiable deliverable URL (deployment preview, Loom, Figma, doc, or GitHub PR/commit) plus a short delivery summary.
- When a GitHub URL is provided, the Arbiter uses resilient GitHub API fetching (handling rate limits, PR files, and commit diffs cleanly).
- The AI Arbiter is framed as a **Neutral Mediator** summarizing `Scope` → `Proof` → `Rejection Reason` to help both sides settle via `resolve_dispute`—never claiming to force-settle deadlocks autonomously.
- Simply raising a dispute does not penalize `ReputationRecord`.

#### Implementation Steps
1. **Deliverable Submission & Rejection UX (`app/src/components/MilestoneTracker.tsx`):**
   - Update submission modal copy and validation to explicitly welcome live URLs, Figma/Loom links, or GitHub PRs/commits.
   - Require client rejections to state which milestone criterion was not met.
2. **Improve GitHub API Integration (`app/src/agent/tools/` & `app/src/app/api/arbiter/route.ts`):**
   - Support optional `GITHUB_TOKEN` env var for higher API rate limits, cleaner PR/commit diff truncation, and graceful fallback when links are non-GitHub or private.
3. **Neutral Mediator Copy & Reputation Fairness:**
   - Update `app/src/components/ArbiterCard.tsx` copy to reflect neutral mediation and clear next steps if parties disagree.
   - Review `program/src/instructions/` so `disputed_count` is either informational-only (not subtracted from `reputation_score`) or only incremented on resolved fault rather than merely opening a dispute.

---

### Step 3: Portable Reputation Entry Point & Dashboard Polish

#### Target Behavior
- The home page directs freelancers to their portable reputation card rather than a dead-end name-registration form.
- Freelancers can copy their `/profile/[wallet]` URL in one click to share in bios or DMs.
- Dashboard contract cards display accurate currency labels (`SOL` vs `USDC`).

#### Implementation Steps
1. **Update Home Page (`app/src/app/page.tsx`):**
   - Update the `"I'm a freelancer"` CTA to **"My Reputation"** (routing to `/profile/[wallet]` when connected, or `/profile/create` with clear context that claiming a display name is optional).
2. **Profile Sharing (`app/src/app/profile/[wallet]/page.tsx`):**
   - Add a **Copy Profile Link** button and optional inline prompt to claim a display name if unregistered.
3. **Fix Dashboard Currency Display (`app/src/app/dashboard/page.tsx`):**
   - Check `account.tokenMint` so USDC contracts format with 6 decimals (`USDC`) instead of `lamportsToSol`.

---

### Step 4 (Last Phase): Test Deduplication & Splitting >300-Line Files

A repo-wide scan of `program/`, `tests/`, and `app/src/` identified **5 files over 300 lines**:

| File | Current Lines | Action |
| :--- | :---: | :--- |
| `tests/trust-ledger.ts` | 1,233 | **Split** into focused <300-line test files |
| `app/src/tests/trust-ledger.test.ts` | 1,107 | **Deduplicate** down to a small frontend smoke test (<200 lines) |
| `program/src/instructions/resolve_dispute.rs` | 426 | **Keep as-is** (splitting Anchor `#[derive(Accounts)]` + CPI logic adds boilerplate for minimal gain) |
| `app/src/components/MilestoneTracker.tsx` | 419 | **Split** into small subcomponents (<200 lines each) |
| `app/src/app/hire/page.tsx` | 363 | **Split** form/validation helpers (<250 lines) |

#### Implementation Steps
1. **Deduplicate Frontend Contract Tests (`app/src/tests/trust-ledger.test.ts`):**
   - Remove the 30-case duplication of `tests/trust-ledger.ts`.
   - Keep a concise smoke test verifying that the frontend IDL (`app/src/types/idl.ts`), PDA helpers (`app/src/lib/pda.ts`), and account decoders work end-to-end (1 SOL flow + 1 USDC flow).
   - Keep `app/src/tests/auth-and-rate-limit.test.ts` (180 lines) as-is.
2. **Split Root Program Tests (`tests/`):**
   - Extract shared setup (`fundWallet`, provider/program helpers, mint helpers) into `tests/helpers.ts`.
   - Split tests by domain so each file stays under 300 lines:
     - `tests/profile-and-config.test.ts`
     - `tests/escrow-sol.test.ts`
     - `tests/escrow-usdc.test.ts`
     - `tests/disputes.test.ts`
     - `tests/invite-accept.test.ts` (for Step 1)
   - Update the test glob in `package.json` and `Anchor.toml` from `tests/**/trust-ledger.ts` to `tests/**/*.test.ts` (so `helpers.ts` is not executed as a test suite).
3. **Split Oversized UI Files:**
   - Extract `SubmitDeliverableModal.tsx` and `RejectMilestoneModal.tsx` (or `MilestoneItem.tsx`) from `app/src/components/MilestoneTracker.tsx`.
   - Extract milestone spec editor / validation helpers from `app/src/app/hire/page.tsx` into `app/src/lib/hire-validation.ts` and `app/src/components/MilestoneSpecEditor.tsx`.

---

## 3) Delivery Phases & Execution Strategy

| Phase | Execution Model | Steps | Focus & Deliverables |
| :--- | :---: | :--- | :--- |
| **Phase 3.1** | **Single Sweep** | Step 1 | **Shareable Escrow Links:** `accept_contract` on-chain, optional freelancer in `create_contract`, IDL sync, `/hire` invite mode, and `/contract/[pda]` accept flow. |
| **Phase 3.2** | **Single Sweep** | Step 2 | **Multi-Format Proof & Neutral Mediation:** Flexible deliverable proof inputs, improved GitHub API diff fetching, neutral mediator UX, and fair dispute reputation handling. |
| **Phase 3.3** | **Single Sweep** | Step 3 | **Portable Reputation & Dashboard Polish:** Home CTA update, profile link sharing, and USDC formatting fix on `/dashboard`. |
| **Phase 3.4** | **Cleanup Sweep** | Step 4 | **Test & File Hygiene:** Deduplicate `app/src/tests/trust-ledger.test.ts`, split `tests/` into <300-line suites, and modularize `MilestoneTracker.tsx` and `hire/page.tsx`. |

---

## 4) Verification & Acceptance Criteria

1. **Invite-Link Escrow Flow:**
   - Client creates and funds a contract without entering a freelancer pubkey.
   - A separate wallet opens `/contract/[pda]`, calls `accept_contract`, and can immediately submit deliverables.
   - Self-acceptance by the client wallet is rejected on-chain.
2. **Multi-Format Proof & Arbiter:**
   - Non-GitHub proof URLs (e.g., live deployment or Loom links) submit and display cleanly without breaking `/api/arbiter`.
   - GitHub PR/commit URLs still trigger diff inspection when accessible.
3. **Clean Test & File Structure:**
   - Every test file in `tests/` and `app/src/tests/` is under 300 lines and passes via `anchor test` / `pnpm test`.
   - `MilestoneTracker.tsx` and `hire/page.tsx` are under 300 lines each, and `pnpm lint` + `pnpm build` pass cleanly.
