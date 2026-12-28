export type FundAction =
  | 'collect'
  | 'deposit_freeze'
  | 'refund'
  | 'compensation';

export type FundOperationStatus = 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';

export interface FundOperationInput {
  operationKey: string;
  amountFen: bigint;
  currency: 'CNY';
  metadata?: Record<string, string>;
}

export interface FundOperationResult {
  operationKey: string;
  channelTxnId: string;
  status: FundOperationStatus;
  amountFen: bigint;
  currency: 'CNY';
  idempotent: boolean;
}

export interface FundCallbackPayload {
  operationKey: string;
  channelTxnId: string;
  status: FundOperationStatus;
  amountFen: bigint;
  currency: 'CNY';
  occurredAt: string;
}

export interface FundProvider {
  collect(input: FundOperationInput): Promise<FundOperationResult>;
  freezeDeposit(input: FundOperationInput): Promise<FundOperationResult>;
  refund(input: FundOperationInput): Promise<FundOperationResult>;
  compensate(input: FundOperationInput): Promise<FundOperationResult>;
  query(operationKey: string): Promise<FundOperationResult | null>;
  verifyCallback(rawBody: string, signature: string): boolean;
}

export class MockFundProvider implements FundProvider {
  private readonly operations = new Map<string, FundOperationResult>();

  async collect(input: FundOperationInput): Promise<FundOperationResult> {
    return this.execute('collect', input);
  }

  async freezeDeposit(input: FundOperationInput): Promise<FundOperationResult> {
    return this.execute('deposit_freeze', input);
  }

  async refund(input: FundOperationInput): Promise<FundOperationResult> {
    return this.execute('refund', input);
  }

  async compensate(input: FundOperationInput): Promise<FundOperationResult> {
    return this.execute('compensation', input);
  }

  async query(operationKey: string): Promise<FundOperationResult | null> {
    return this.operations.get(operationKey) ?? null;
  }

  verifyCallback(_rawBody: string, signature: string): boolean {
    return signature === 'mock-signature';
  }

  private async execute(
    _action: FundAction,
    input: FundOperationInput
  ): Promise<FundOperationResult> {
    const existing = this.operations.get(input.operationKey);
    if (existing) {
      return { ...existing, idempotent: true };
    }

    const result: FundOperationResult = {
      operationKey: input.operationKey,
      channelTxnId: `mock_txn_${input.operationKey}`,
      status: 'SUCCEEDED',
      amountFen: input.amountFen,
      currency: input.currency,
      idempotent: false
    };
    this.operations.set(input.operationKey, result);
    return result;
  }
}

export interface SmsSendInput {
  phone: string;
  code: string;
  requestId: string;
}

export interface SmsSendResult {
  requestId: string;
  providerMessageId: string;
  status: 'SENT';
}

export interface SmsProvider {
  sendCode(input: SmsSendInput): Promise<SmsSendResult>;
}

export class MockSmsProvider implements SmsProvider {
  async sendCode(input: SmsSendInput): Promise<SmsSendResult> {
    return {
      requestId: input.requestId,
      providerMessageId: `mock_sms_${input.requestId}`,
      status: 'SENT'
    };
  }
}

export type LlmTask = 'parse_requirement' | 'parse_profile' | 'parse_resource' | 'moderate' | 'rerank';

export interface LlmRequest {
  task: LlmTask;
  input: string;
  requestId: string;
}

export interface LlmResponse {
  requestId: string;
  task: LlmTask;
  mode: 'mock';
  status: 'SUCCEEDED' | 'DEGRADED';
  payload: Record<string, unknown>;
}

export interface LlmProvider {
  run(input: LlmRequest): Promise<LlmResponse>;
}

export class MockLlmProvider implements LlmProvider {
  async run(input: LlmRequest): Promise<LlmResponse> {
    return {
      requestId: input.requestId,
      task: input.task,
      mode: 'mock',
      status: 'SUCCEEDED',
      payload: { source: 'mock', input: input.input }
    };
  }
}

export interface AsrRequest {
  mediaKey: string;
  requestId: string;
}

export interface AsrResponse {
  requestId: string;
  mediaKey: string;
  status: 'SUCCEEDED' | 'MANUAL_REVIEW';
  text: string | null;
}

export interface AsrProvider {
  transcribe(input: AsrRequest): Promise<AsrResponse>;
}

export class MockAsrProvider implements AsrProvider {
  async transcribe(input: AsrRequest): Promise<AsrResponse> {
    return {
      requestId: input.requestId,
      mediaKey: input.mediaKey,
      status: 'MANUAL_REVIEW',
      text: null
    };
  }
}

export interface EmbeddingRequest {
  text: string;
  requestId: string;
}

export interface EmbeddingResponse {
  requestId: string;
  model: 'fixture-embedding-1024';
  vector: number[];
}

export interface EmbeddingProvider {
  embed(input: EmbeddingRequest): Promise<EmbeddingResponse>;
}

export class MockEmbeddingProvider implements EmbeddingProvider {
  async embed(input: EmbeddingRequest): Promise<EmbeddingResponse> {
    const vector = Array.from({ length: 1024 }, () => 0);
    vector[0] = 1;
    return { requestId: input.requestId, model: 'fixture-embedding-1024', vector };
  }
}
