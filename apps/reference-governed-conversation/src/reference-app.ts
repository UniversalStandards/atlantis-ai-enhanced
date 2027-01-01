import {
  ConversationAccessDeniedError,
  ConversationApprovalStateError,
  ConversationPolicyDeniedError,
  GovernedConversationService,
  type ConversationSnapshot,
} from "@atlantis/event-store/governed-conversation";
import {
  ApprovalRejectedError,
  type ApprovalRequest,
  type ApprovalResolution,
} from "@atlantis/contracts/approval-control";
import type { StoredEvent } from "@atlantis/event-store";

export interface ReferenceIdentity {
  readonly tenantId: string;
  readonly userId: string;
}

export interface ReferenceBrowserView {
  readonly identity: ReferenceIdentity | null;
  readonly conversationId: string | null;
  readonly messages: ConversationSnapshot["messages"];
  readonly pendingApproval: ApprovalRequest | null;
  readonly auditEvents: readonly StoredEvent[];
}

export interface ReferenceBrowserSessionState {
  readonly identity: ReferenceIdentity | null;
  readonly conversationId: string | null;
}

function requireNonEmpty(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) throw new Error(`${field} must be non-empty`);
  return trimmed;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function copyIdentity(identity: ReferenceIdentity): ReferenceIdentity {
  return Object.freeze({
    tenantId: requireNonEmpty(identity.tenantId, "tenantId"),
    userId: requireNonEmpty(identity.userId, "userId"),
  });
}

export class ReferenceConversationApp {
  private currentIdentity: ReferenceIdentity | null = null;
  private currentConversationId: string | null = null;
  private pendingApproval: ApprovalRequest | null = null;
  private sessionRevision = 0;

  public constructor(
    private readonly service: GovernedConversationService = new GovernedConversationService(),
  ) {}

  public signIn(identity: ReferenceIdentity): ReferenceIdentity {
    this.currentIdentity = copyIdentity(identity);
    this.sessionRevision += 1;
    return this.currentIdentity;
  }

  public signOut(): void {
    this.currentIdentity = null;
    this.currentConversationId = null;
    this.pendingApproval = null;
    this.sessionRevision += 1;
  }

  public createConversation(): string {
    const identity = this.requireSignedInIdentity();
    const conversationId = this.service.createConversation(identity.tenantId, identity.userId);
    this.currentConversationId = conversationId;
    this.sessionRevision += 1;
    this.pendingApproval = null;
    return conversationId;
  }

  public openConversation(conversationId: string): void {
    const nextConversationId = requireNonEmpty(conversationId, "conversationId");
    if (nextConversationId !== this.currentConversationId) {
      this.currentConversationId = nextConversationId;
      this.sessionRevision += 1;
    }
    if (this.currentIdentity === null) {
      this.pendingApproval = null;
      return;
    }
    try {
      this.pendingApproval = this.service.readPendingToolApproval(
        this.currentIdentity,
        this.currentConversationId,
      );
    } catch (error) {
      if (!(error instanceof ConversationAccessDeniedError)) {
        throw error;
      }
      this.pendingApproval = null;
    }
  }

  public async sendMessage(
    content: string,
    onChunk?: (chunk: string) => void,
  ): Promise<readonly string[]> {
    const { identity, conversationId } = this.requireSession();
    this.ensureOwnedConversation(identity, conversationId);
    const revision = this.sessionRevision;
    return this.service.sendMessage(
      identity,
      conversationId,
      requireNonEmpty(content, "content"),
      onChunk === undefined ? undefined : (chunk) => {
        if (revision === this.sessionRevision) onChunk(chunk);
      },
    );
  }

  public requestHarmlessTool(toolName: string): ApprovalRequest {
    const { identity, conversationId } = this.requireSession();
    this.ensureOwnedConversation(identity, conversationId);
    const request = this.service.buildToolApproval(
      identity,
      conversationId,
      requireNonEmpty(toolName, "toolName"),
    );
    this.pendingApproval = request;
    return request;
  }

  public executePendingTool(resolution?: ApprovalResolution): string {
    const { identity, conversationId } = this.requireSession();
    const request = this.pendingApproval;
    if (request === null) throw new Error("no pending approval request");
    if (request.executionId !== conversationId) throw new Error("pending approval does not match active conversation");
    this.ensureOwnedConversation(identity, conversationId);
    try {
      const result = this.service.executeHarmlessTool(identity, request, resolution);
      this.pendingApproval = null;
      return result;
    } catch (error) {
      if (
        error instanceof ApprovalRejectedError ||
        error instanceof ConversationApprovalStateError ||
        error instanceof ConversationPolicyDeniedError
      ) {
        this.pendingApproval = null;
      }
      throw error;
    }
  }

  public approvePendingTool(resolvedBy: string, resolvedAt: string): string {
    const request = this.pendingApproval;
    if (request === null) throw new Error("no pending approval request");
    const resolution: ApprovalResolution = Object.freeze({
      approvalId: request.approvalId,
      executionId: request.executionId,
      requestVersion: request.requestVersion,
      decision: "approved",
      resolvedBy: requireNonEmpty(resolvedBy, "resolvedBy"),
      resolvedAt: requireNonEmpty(resolvedAt, "resolvedAt"),
    });
    const result = this.executePendingTool(resolution);
    this.pendingApproval = null;
    return result;
  }

  public deleteConversation(): void {
    const { identity, conversationId } = this.requireSession();
    this.ensureOwnedConversation(identity, conversationId);
    this.service.deleteConversation(identity, conversationId);
    this.currentConversationId = null;
    this.pendingApproval = null;
    this.sessionRevision += 1;
  }

  public readConversation(): ConversationSnapshot {
    const { identity, conversationId } = this.requireSession();
    return this.ensureOwnedConversation(identity, conversationId);
  }

  public readAuditEvents(): readonly StoredEvent[] {
    const { identity, conversationId } = this.requireSession();
    return this.service.readAuditEvents(identity, conversationId);
  }

  public view(): ReferenceBrowserView {
    const identity = this.currentIdentity;
    const conversationId = this.currentConversationId;
    if (identity === null || conversationId === null) {
      return Object.freeze({
        identity,
        conversationId: null,
        messages: Object.freeze([]),
          pendingApproval: null,
          auditEvents: Object.freeze([]),
        });
      }
      let snapshot: ConversationSnapshot;
      try {
        snapshot = this.service.readConversation(identity, conversationId);
    } catch (error) {
      if (!(error instanceof ConversationAccessDeniedError)) {
        throw error;
      }
      return Object.freeze({
        identity,
        conversationId: null,
        messages: Object.freeze([]),
        pendingApproval: null,
        auditEvents: Object.freeze([]),
      });
    }
    const visibleConversationId = snapshot.deleted ? null : conversationId;
    return Object.freeze({
      identity,
      conversationId: visibleConversationId,
      messages: snapshot.messages,
      pendingApproval: snapshot.deleted ? null : this.pendingApproval,
      auditEvents: this.service.readAuditEvents(identity, conversationId),
    });
  }

  public snapshotSessionState(): ReferenceBrowserSessionState {
    return Object.freeze({
      identity: this.currentIdentity,
      conversationId: this.currentConversationId,
    });
  }

  public getSessionRevision(): number {
    return this.sessionRevision;
  }

  public restoreSessionState(state: ReferenceBrowserSessionState): void {
    this.signOut();
    if (state.identity !== null) {
      this.signIn(state.identity);
    }
    if (state.conversationId !== null) {
      this.openConversation(state.conversationId);
    }
  }

  private requireSignedInIdentity(): ReferenceIdentity {
    if (this.currentIdentity === null) throw new Error("reference sign-in required");
    return this.currentIdentity;
  }

  private requireSession(): { readonly identity: ReferenceIdentity; readonly conversationId: string } {
    const identity = this.requireSignedInIdentity();
    const conversationId = this.currentConversationId;
    if (conversationId === null) throw new Error("conversation not created");
    return Object.freeze({ identity, conversationId });
  }

  private ensureOwnedConversation(identity: ReferenceIdentity, conversationId: string): ConversationSnapshot {
    const snapshot = this.service.readConversation(identity, conversationId);
    if (snapshot.deleted) throw new Error("conversation not found");
    return snapshot;
  }
}

export function renderReferenceAppShell(view: ReferenceBrowserView): string {
  const identityLine = view.identity === null
    ? "signed-out"
    : `tenant=${view.identity.tenantId};user=${view.identity.userId}`;
  const approvalLine = view.pendingApproval === null
    ? "none"
    : `${view.pendingApproval.approvalId}:${view.pendingApproval.stepId}`;
  const messageLines = view.messages.map((message) => `${message.role}:${message.content}`);
  const auditLines = view.auditEvents.map((event) => event.eventType);
  const policyEvent = [...view.auditEvents].reverse().find((event) => {
    const payload = event.payload as { readonly policyDecision?: string; readonly policyReason?: string };
    return typeof payload.policyDecision === "string" && typeof payload.policyReason === "string";
  });
  const policyLine = policyEvent === undefined
    ? "none"
    : (() => {
      const payload = policyEvent.payload as {
        readonly policyDecision: string;
        readonly policyReason: string;
      };
      return `${payload.policyDecision}:${payload.policyReason}`;
    })();
  return [
    "<main data-app='reference-governed-conversation'>",
    `<section data-context='identity'>${escapeHtml(identityLine)}</section>`,
    `<section data-context='conversation'>${escapeHtml(view.conversationId ?? "none")}</section>`,
    `<section data-context='messages'>${escapeHtml(messageLines.join("|"))}</section>`,
    "<section data-context='streaming-assistant' aria-live='polite'></section>",
    `<section data-context='pending-approval'>${escapeHtml(approvalLine)}</section>`,
    `<section data-context='policy'>${escapeHtml(policyLine)}</section>`,
    `<section data-context='audit'>${escapeHtml(auditLines.join("|"))}</section>`,
    "</main>",
  ].join("");
}
