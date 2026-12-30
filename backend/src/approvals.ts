/**
 * MCP / sensitive-operation approval security.
 *
 *  - Short-lived approval requests (default 5 minutes)
 *  - Cryptographically secure approval tokens (32-byte random)
 *  - One-time token consumption (atomic state transition)
 *  - Replay prevention (consumed/expired tokens rejected)
 *  - Expiration handling
 *  - Agent ownership validation
 *  - Tool ownership validation
 *  - Audit logging (via store auditLogs)
 *
 * Simultaneous requests cannot consume the same token twice: the transition
 * pending -> approved/consumed is performed as a single check-and-set against
 * the store, and the token is marked consumed before execution.
 */
import crypto from 'node:crypto';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';

export interface ApprovalRecord {
  id: string;
  workspaceId: string;
  agentId: string;
  toolId: string; // e.g. mcp serverId:toolName or connector id
  toolName: string;
  args: Record<string, unknown>;
  token: string; // raw token returned once to the approver
  tokenHash: string; // sha256 of token (stored; raw never persisted after creation response)
  status: ApprovalStatus;
  requestedBy: string; // agent id
  expiresAt: string;
  decidedAt?: string;
  decidedBy?: string;
  consumedAt?: string;
  createdAt: string;
}

export const APPROVAL_TTL_MS = 5 * 60_000;

export function generateApprovalToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: crypto.createHash('sha256').update(token).digest('hex') };
}

export function createApproval(input: { workspaceId: string; agentId: string; toolId: string; toolName: string; args: Record<string, unknown>; requestedBy?: string }): ApprovalRecord {
  const { token, hash } = generateApprovalToken();
  const now = new Date();
  return {
    id: `appr-${crypto.randomUUID().slice(0, 8)}`,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    toolId: input.toolId,
    toolName: input.toolName,
    args: input.args,
    token,
    tokenHash: hash,
    status: 'pending',
    requestedBy: input.requestedBy ?? input.agentId,
    expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS).toISOString(),
    createdAt: now.toISOString(),
  };
}

export function isExpired(a: ApprovalRecord): boolean {
  return Date.parse(a.expiresAt) < Date.now();
}

/**
 * Validate an approval token for consumption. Returns an error string or null.
 * Checks: existence, hash match, agent ownership, tool ownership, expiry,
 * grant state (must be 'approved'), single-use (consumed/rejected rejected).
 */
export function validateApprovalToken(a: ApprovalRecord | null, presentedToken: string, opts: { agentId: string; toolId: string }): string | null {
  if (!a) return 'Approval not found.';
  const presentedHash = crypto.createHash('sha256').update(presentedToken).digest('hex');
  if (presentedHash !== a.tokenHash) return 'Invalid approval token.';
  if (a.agentId !== opts.agentId) return 'Approval does not belong to this agent.';
  if (a.toolId !== opts.toolId) return 'Approval does not belong to this tool.';
  if (a.status === 'consumed') return 'Approval token already consumed (replay prevented).';
  if (a.status === 'rejected') return 'Approval was rejected.';
  if (a.status === 'expired' || isExpired(a)) return 'Approval token expired.';
  // Only an explicitly granted approval may be consumed. A pending request is
  // NOT consumable — otherwise an agent could self-approve its own sensitive call.
  if (a.status !== 'approved') return `Approval is in state "${a.status}" and cannot be consumed.`;
  return null;
}

/** Public view — never exposes the raw token. */
export function publicApproval(a: ApprovalRecord): Record<string, unknown> {
  const { token, tokenHash, ...rest } = a as any;
  return { ...rest, tokenPreview: token ? `${token.slice(0, 6)}••••` : undefined };
}
