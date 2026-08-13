import type {
  ProviderExecutionCheckpoint,
  ProviderExecutionIdentity,
  RecordPollPendingInput,
  RecordReadyInput,
  RecordSubmittedInput,
  RecordTerminalInput,
  ReserveProviderSubmissionInput,
  ReserveProviderSubmissionResult,
} from '@aivoya/database'

export interface LiveDiscoveryProviderExecutionStatePort {
  reserveSubmission(input: ReserveProviderSubmissionInput): Promise<ReserveProviderSubmissionResult>
  load(input: ProviderExecutionIdentity): Promise<ProviderExecutionCheckpoint | null>
  recordSubmitted(input: RecordSubmittedInput): Promise<ProviderExecutionCheckpoint>
  recordPollPending(input: RecordPollPendingInput): Promise<ProviderExecutionCheckpoint>
  recordReady(input: RecordReadyInput): Promise<ProviderExecutionCheckpoint>
  recordTerminal(input: RecordTerminalInput): Promise<ProviderExecutionCheckpoint>
}
