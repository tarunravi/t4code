import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { OrchestratorMcpService } from "../mcp/OrchestratorMcpService.ts";
import { PeerForwarding } from "../peer/PeerForwarding.ts";

// Bot tests supply their in-memory state at the service boundary. A new call must
// declare its implementation in the scenario instead of silently returning nothing.
function unexpected(): never {
  throw new Error("Unexpected operation in the bot test environment");
}

const threadOperations = {
  recoverDelegatedTask: unexpected,
  cancelDelegatedTask: unexpected,
  delegatedTaskResultPending: unexpected,
  dispatch: unexpected,
  searchThreadStream: unexpected,
  searchThread: unexpected,
  getThreadHistoryPage: unexpected,
  getTimelinePage: unexpected,
  getMessageCount: unexpected,
  getRunCount: unexpected,
  getMessagesById: unexpected,
  getTurnItem: unexpected,
  getThreadRecords: unexpected,
  getWorkspaceMoveBlocker: unexpected,
  hasUnsettledCheckpointCapture: unexpected,
  awaitActiveSteerDelivery: unexpected,
  listAppOwnedChildThreadIds: unexpected,
  findAppOwnedTaskThreadId: unexpected,
  getThreadProjection: unexpected,
  getCheckpointContext: unexpected,
  getThreadSnapshot: unexpected,
  getThreadSnapshotWindow: unexpected,
  getAgentAwarenessSnapshot: unexpected,
  getShellSnapshot: unexpected,
  listActiveSubagentThreadIds: unexpected,
  countThreads: unexpected,
  listActiveShellIndex: unexpected,
  listOlderSettledThreads: unexpected,
  readShellSnapshot: unexpected,
  getThreadShell: unexpected,
  getThreadLinkMetadata: unexpected,
  getThreadTitles: unexpected,
  getThreadEventSequence: unexpected,
  streamStoredEvents: Stream.empty,
  streamStoredEventsFrom: unexpected,
  streamDomainEvents: Stream.empty,
  streamDomainEventsFrom: unexpected,
};

export function orchestration(operations: Partial<OrchestratorV2["Service"]>) {
  return Layer.succeed(OrchestratorV2, {
    ...threadOperations,
    resumeQueuedRuns: Effect.succeed(0),
    recoverDelegatedTasks: Effect.void,
    interruptRunFollowingRestart: unexpected,
    restartContinuationPending: unexpected,
    awaitRestartContinuation: unexpected,
    autoArmLimitRecovery: unexpected,
    getTranscriptByteFloor: unexpected,
    getPullRequestSnapshot: unexpected,
    listActiveThreads: unexpected,
    findGuestShareThreadId: unexpected,
    findManagedBotThreadId: unexpected,
    listManagedBotThreadIds: unexpected,
    findThread: unexpected,
    ...operations,
  });
}

export function threads(operations: Partial<ThreadManagementService["Service"]>) {
  return Layer.succeed(ThreadManagementService, {
    ...threadOperations,
    ensureLegacyTranscript: unexpected,
    getThreadTranscript: unexpected,
    getProjectThreadRecords: unexpected,
    listProjectThreads: unexpected,
    sendToThread: unexpected,
    submitRunOutput: unexpected,
    assertProviderInstanceEnabled: unexpected,
    isProviderInstanceEnabledForProject: unexpected,
    hasReceipt: unexpected,
    waitForThread: unexpected,
    settleAfterRun: unexpected,
    settleThread: unexpected,
    interruptThread: unexpected,
    stopWorkflow: unexpected,
    forceStopThread: unexpected,
    awaitBackgroundTasks: unexpected,
    stopDelegatedTasks: unexpected,
    ...operations,
  });
}

export function projects(operations: Partial<ProjectService["Service"]>) {
  return Layer.succeed(ProjectService, {
    create: unexpected,
    bootstrap: unexpected,
    update: unexpected,
    finishClone: unexpected,
    delete: unexpected,
    getById: unexpected,
    getByWorkspaceRoot: unexpected,
    workspaceScanDirectory: unexpected,
    snapshot: Effect.die(new Error("Unexpected project snapshot")),
    listPage: unexpected,
    getShell: unexpected,
    listShells: unexpected,
    topologyRevision: Effect.succeed(0),
    ...operations,
  });
}

export function sessions(operations: Partial<SessionStore["Service"]>) {
  return Layer.succeed(SessionStore, {
    cookieName: "t3_session",
    legacyCookieName: undefined,
    issue: unexpected,
    renew: unexpected,
    verify: unexpected,
    extend: unexpected,
    issueWebSocketToken: unexpected,
    verifyWebSocketToken: unexpected,
    listActive: unexpected,
    streamChanges: Stream.empty,
    awaitInvalidation: unexpected,
    revoke: unexpected,
    revokeAllExcept: unexpected,
    proofKeyThumbprintOf: unexpected,
    revokeByProofKey: unexpected,
    markConnected: unexpected,
    markDisconnected: unexpected,
    ...operations,
  });
}

export function auth(operations: Partial<EnvironmentAuth["Service"]>) {
  return Layer.succeed(EnvironmentAuth, {
    getDescriptor: unexpected,
    getSessionState: unexpected,
    createBrowserSession: unexpected,
    exchangeBootstrapCredentialForAccessToken: unexpected,
    renewAccessToken: unexpected,
    createPairingLink: unexpected,
    issueConnectCredential: unexpected,
    approveConnectDevice: unexpected,
    connectRequestsShowingCode: unexpected,
    connectDevicesShowingCode: unexpected,
    listConnectDevices: unexpected,
    revokeConnectDevice: unexpected,
    issuePairingCredential: unexpected,
    issueStartupPairingCredential: unexpected,
    listPairingLinks: unexpected,
    revokePairingLink: unexpected,
    issueSession: unexpected,
    listSessions: unexpected,
    revokeSession: unexpected,
    listClientSessions: unexpected,
    revokeClient: unexpected,
    revokeClientSession: unexpected,
    revokeOtherClientSessions: unexpected,
    authenticateHttpRequest: unexpected,
    authenticateWebSocketUpgrade: unexpected,
    issueWebSocketTicket: unexpected,
    issueStartupPairingUrl: unexpected,
    authenticateMcpClient: unexpected,
    revokeMcpClientToken: unexpected,
    otherSessionRevocationCount: Effect.succeed(0),
    issueMcpClientSession: unexpected,
    consumeMcpApprovalCode: unexpected,
    ...operations,
  });
}

export function mcp(operations: Partial<OrchestratorMcpService["Service"]>) {
  return Layer.succeed(OrchestratorMcpService, {
    capabilities: unexpected,
    delegateTask: unexpected,
    taskStatus: unexpected,
    cancelTask: unexpected,
    createThreads: unexpected,
    scheduleTask: unexpected,
    listScheduledTasks: unexpected,
    updateScheduledTask: unexpected,
    deleteScheduledTask: unexpected,
    requestSecret: unexpected,
    listThreads: unexpected,
    readThread: unexpected,
    sendToThread: unexpected,
    waitForThread: unexpected,
    interruptThread: unexpected,
    forceStopThread: unexpected,
    ...operations,
  });
}

export function peers(operations: Partial<PeerForwarding["Service"]>) {
  return Layer.succeed(PeerForwarding, {
    call: unexpected,
    readThread: unexpected,
    interruptThread: unexpected,
    waitForThread: unexpected,
    links: unexpected,
    ...operations,
  });
}
