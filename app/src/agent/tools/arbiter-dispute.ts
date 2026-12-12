import { Connection, PublicKey } from "@solana/web3.js";
import { Program } from "@anchor-lang/core";
import { IDL } from "@/types/idl";
import { contracts, reputationRecords } from "@/types/accounts";
import { deriveReputationPda } from "@/lib/pda";

export interface DisputeEvidence {
  contractAddress: string;
  milestoneIndex: number;
  client: string;
  freelancer: string;
  agreedScope: string;
  submittedDeliverable: string;
  rejectionReason: string;
  currency: "SOL" | "USDC";
  amount: string;
  freelancerReputation: {
    completedCount: number;
    disputedCount: number;
    reputationScore: string;
  };
  clientReputation: {
    completedCount: number;
    disputedCount: number;
    reputationScore: string;
  };
  deliverableDetails?: {
    type: "github_commit" | "github_pr" | "url" | "text";
    diffSummary?: string;
    verifiedAccessible: boolean;
  };
}

export interface ArbiterVerdict {
  verdict: "release_to_freelancer" | "refund_to_client" | "split";
  certainty_score: number; // 0.00 to 1.00
  summary: string;
  findings: {
    scopeAnalysis: string;
    deliverableVerification: string;
    rejectionMerit: string;
  };
  recommendation: string;
}

const connection = new Connection(
  process.env.RPC_URL ?? "https://api.devnet.solana.com",
  "confirmed"
);
const program = new Program(IDL, { connection });

type GitHubFileEntry = {
  filename: string;
  additions: number;
  deletions: number;
  patch?: string;
};

type GitHubCommitResponse = {
  commit?: { message?: string };
  files?: GitHubFileEntry[];
};

type GitHubPrResponse = {
  title?: string;
  body?: string;
  state?: string;
  changed_files?: number;
};

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "TrustLedger-Mediator-Agent",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

function summarizeGitHubFiles(files: GitHubFileEntry[]): string {
  const list = files
    .map((f) => `${f.filename} (+${f.additions}/-${f.deletions})`)
    .slice(0, 15)
    .join(", ");
  const patchSample = files
    .filter((f) => f.patch)
    .map((f) => `File ${f.filename}:\n${f.patch!.slice(0, 400)}`)
    .slice(0, 3)
    .join("\n---\n");
  return `Files changed: ${list || "none"}.${patchSample ? ` Sample patch:\n${patchSample}` : ""}`;
}

/**
 * Parses deliverable URLs: fetches GitHub commit/PR diffs when a public GitHub link is provided,
 * or checks reachability for live preview / Figma / Loom / doc URLs.
 */
export async function fetchGitHubEvidence(
  deliverableUri: string
): Promise<{ type: "github_commit" | "github_pr" | "url" | "text"; diffSummary?: string; verifiedAccessible: boolean }> {
  const trimmed = deliverableUri.trim();
  const headers = githubHeaders();

  // Match GitHub commit: github.com/:owner/:repo/commit/:hash
  const commitMatch = trimmed.match(
    /github\.com\/([^/]+)\/([^/]+)\/commit\/([a-f0-9]+)/i
  );
  if (commitMatch) {
    const [, owner, repo, hash] = commitMatch;
    try {
      const apiUrl = `https://api.github.com/repos/${owner}/${repo}/commits/${hash}`;
      const res = await fetch(apiUrl, { headers, signal: AbortSignal.timeout(5000) });

      if (res.ok) {
        const data = (await res.json()) as GitHubCommitResponse;
        const message = data.commit?.message ?? "";
        const fileSummary = summarizeGitHubFiles(data.files ?? []);

        return {
          type: "github_commit",
          verifiedAccessible: true,
          diffSummary: `Commit message: "${message}". ${fileSummary}`,
        };
      }
    } catch {
      // Fall through if GitHub API is unreachable or rate limited
    }
    return {
      type: "github_commit",
      verifiedAccessible: false,
      diffSummary: `GitHub commit URL provided: ${trimmed}. Note: Could not query GitHub API (may be private repo or rate limited).`,
    };
  }

  // Match GitHub pull request: github.com/:owner/:repo/pull/:number
  const prMatch = trimmed.match(
    /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i
  );
  if (prMatch) {
    const [, owner, repo, prNum] = prMatch;
    try {
      const [prRes, filesRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${prNum}`, {
          headers,
          signal: AbortSignal.timeout(5000),
        }),
        fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${prNum}/files?per_page=15`, {
          headers,
          signal: AbortSignal.timeout(5000),
        }),
      ]);

      if (prRes.ok) {
        const data = (await prRes.json()) as GitHubPrResponse;
        const files = filesRes.ok ? ((await filesRes.json()) as GitHubFileEntry[]) : [];
        const title = data.title ?? "";
        const body = (data.body ?? "").slice(0, 300);
        const state = data.state ?? "unknown";
        const changedFiles = data.changed_files ?? files.length;
        const fileSummary = files.length > 0 ? ` ${summarizeGitHubFiles(files)}` : "";

        return {
          type: "github_pr",
          verifiedAccessible: true,
          diffSummary: `PR #${prNum} (${state}): "${title}". Description: "${body}". Changed files: ${changedFiles}.${fileSummary}`,
        };
      }
    } catch {
      // Fall through
    }
    return {
      type: "github_pr",
      verifiedAccessible: false,
      diffSummary: `GitHub Pull Request URL provided: ${trimmed}. Could not query GitHub API directly (may be private repo or rate limited).`,
    };
  }

  // Generic URL (live deployment, Loom, Figma, Notion, etc.)
  if (/^https?:\/\//i.test(trimmed)) {
    let reachable = false;
    try {
      const headRes = await fetch(trimmed, {
        method: "HEAD",
        redirect: "follow",
        signal: AbortSignal.timeout(4000),
      });
      reachable = headRes.ok;
    } catch {
      reachable = false;
    }
    return {
      type: "url",
      verifiedAccessible: reachable,
      diffSummary: `Deliverable URL (${reachable ? "reachable" : "unverified/unreachable"}): ${trimmed}`,
    };
  }

  return {
    type: "text",
    verifiedAccessible: true,
    diffSummary: `Textual proof or reference provided: ${trimmed}`,
  };
}

/**
 * Fetches contract state, client/freelancer reputation, and deliverable evidence for a given milestone
 */
export async function collectDisputeEvidence(
  contractAddress: string,
  milestoneIndex: number
): Promise<DisputeEvidence> {
  const contractPubkey = new PublicKey(contractAddress);
  const contractAcc = await contracts(program).fetch(contractPubkey);

  if (milestoneIndex < 0 || milestoneIndex >= contractAcc.milestoneCount) {
    throw new Error(`Milestone index ${milestoneIndex} out of bounds (count: ${contractAcc.milestoneCount})`);
  }

  const clientPubkey = contractAcc.client;
  const freelancerPubkey = contractAcc.freelancer;

  const [freelancerRep, clientRep] = await Promise.all([
    reputationRecords(program).fetchNullable(deriveReputationPda(freelancerPubkey)),
    reputationRecords(program).fetchNullable(deriveReputationPda(clientPubkey)),
  ]);

  const agreedScope = contractAcc.milestoneDescriptions?.[milestoneIndex] || "No description provided";
  const submittedDeliverable = contractAcc.submissions?.[milestoneIndex] || "No submission recorded";
  const rejectionReason = contractAcc.rejectionReasons?.[milestoneIndex] || "No rejection reason recorded";

  const isUsdc = !!contractAcc.tokenMint;
  const currency = isUsdc ? "USDC" : "SOL";
  const amountStr = isUsdc
    ? `${(contractAcc.basePayout.toNumber() / 1_000_000).toFixed(2)} USDC`
    : `${(contractAcc.basePayout.toNumber() / 1_000_000_000).toFixed(4)} SOL`;

  const deliverableDetails = await fetchGitHubEvidence(submittedDeliverable);

  return {
    contractAddress,
    milestoneIndex,
    client: clientPubkey.toBase58(),
    freelancer: freelancerPubkey.toBase58(),
    agreedScope,
    submittedDeliverable,
    rejectionReason,
    currency,
    amount: amountStr,
    freelancerReputation: {
      completedCount: freelancerRep?.completedCount ?? 0,
      disputedCount: freelancerRep?.disputedCount ?? 0,
      reputationScore: freelancerRep?.reputationScore ? freelancerRep.reputationScore.toString() : "0",
    },
    clientReputation: {
      completedCount: clientRep?.completedCount ?? 0,
      disputedCount: clientRep?.disputedCount ?? 0,
      reputationScore: clientRep?.reputationScore ? clientRep.reputationScore.toString() : "0",
    },
    deliverableDetails,
  };
}

export const ARBITER_SYSTEM_PROMPT = `You are the Trust Ledger Neutral AI Mediator.
You impartially review disputed freelance service escrow milestones on the Solana blockchain to help both parties reach an informed settlement.

Your goal is to summarize the available evidence and suggest a fair outcome ("release_to_freelancer", "refund_to_client", or "split") with a Certainty Score between 0.00 and 1.00. Your recommendation is advisory—funds only move on-chain when a party concedes or both agree to a split.

Evidence available to you:
1. Agreed Scope / Requirement Spec: What was agreed upon when the contract was created.
2. Submitted Deliverable Proof: A live preview URL, Loom, Figma, document, or GitHub commit/PR link submitted by the freelancer.
3. Deliverable Details: GitHub diff summary (if public GitHub PR/commit) or URL reachability check.
4. Client's Rejection Reason: Which requirement the client claims was not met.
5. On-Chain Reputation History: Informational completed/disputed counts. IMPORTANT: Simply raising a dispute is NOT evidence of fault or bad reputation.

Evaluation Rubrics:
- Release to Freelancer ("release_to_freelancer"):
  * The submitted deliverable reasonably fulfills the agreed milestone scope.
  * The client's rejection demands extra unagreed features (scope creep), subjective aesthetic changes outside the spec, or gives no concrete defect.
  * High certainty (0.85 - 1.00) when verifiable proof directly maps to the agreed specification.

- Refund to Client ("refund_to_client"):
  * The freelancer failed to deliver the required scope, provided an empty/unreachable/unrelated deliverable, or missed essential acceptance criteria.
  * High certainty (0.85 - 1.00) when the deliverable clearly fails or is missing.

- Split 50/50 ("split"):
  * There is genuine ambiguity in the scope, off-platform context is missing (e.g. private repo or external review), or the deliverable is partially complete with minor defects.
  * Certainty typically ranges between 0.60 and 0.84 when compromise is the fairest path.

Output Format:
You MUST respond with valid JSON matching this exact structure:
{
  "verdict": "release_to_freelancer" | "refund_to_client" | "split",
  "certainty_score": <number between 0.00 and 1.00>,
  "summary": "<1-2 sentence executive summary of the evaluation>",
  "findings": {
    "scopeAnalysis": "<analysis of the original milestone requirements>",
    "deliverableVerification": "<analysis of the submitted proof/diff>",
    "rejectionMerit": "<evaluation of client's claim vs actual deliverable>"
  },
  "recommendation": "<concrete next action recommended for client, freelancer, or contract resolution>"
}`;
