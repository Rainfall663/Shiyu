export type FundAction =
  | 'collect'
  | 'deposit_freeze'
  | 'refund'
  | 'compensation';

export type InformationFeeDemandType = '次课单' | '频课单';

export interface InformationFeeQuoteInput {
  demandType: InformationFeeDemandType;
  hourlyRateYuan: number;
  durationHours: 1 | 1.5 | 2 | 2.5 | 3;
  lessonCount?: number;
  weeklyFrequency?: number;
  teacherCreatedAt: number;
  now?: number;
  redeemedFirstOrderCount?: number;
  contributionPoints?: number;
}

export interface InformationFeeQuote {
  faceAmountFen: bigint;
  firstOrderAmountFen: bigint | null;
  contributionAmountFen: bigint | null;
  payableAmountFen: bigint;
  discountType: '首单8折' | '贡献分抵扣' | '无';
  firstOrderEligible: boolean;
  contributionEligible: boolean;
}

const WEEKLY_RATE: Record<number, [bigint, bigint]> = { 1: [75n, 100n], 2: [1n, 1n], 3: [6n, 5n], 4: [7n, 5n], 5: [7n, 4n], 6: [21n, 10n], 7: [49n, 20n] };

export function calculateInformationFee(input: InformationFeeQuoteInput): InformationFeeQuote {
  if (!Number.isInteger(input.hourlyRateYuan) || input.hourlyRateYuan < 20 || input.hourlyRateYuan > 500) throw new Error('HOURLY_RATE_INVALID');
  const durationHalf = Math.round(input.durationHours * 2);
  if (![2, 3, 4, 5, 6].includes(durationHalf)) throw new Error('DURATION_INVALID');
  const lessonValueFen = BigInt(input.hourlyRateYuan) * 100n * BigInt(durationHalf) / 2n;
  let calculated: bigint;
  if (input.demandType === '次课单') {
    if (!Number.isInteger(input.lessonCount) || (input.lessonCount as number) < 1) throw new Error('LESSON_COUNT_INVALID');
    calculated = lessonValueFen * BigInt(input.lessonCount as number) / 10n;
  } else {
    const coefficient = WEEKLY_RATE[input.weeklyFrequency as number];
    if (!coefficient) throw new Error('WEEKLY_FREQUENCY_INVALID');
    calculated = lessonValueFen * coefficient[0] / coefficient[1];
  }
  const faceAmountFen = calculated > 5000n ? calculated : 5000n;
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const firstOrderEligible = input.redeemedFirstOrderCount === 0 && now >= input.teacherCreatedAt && now - input.teacherCreatedAt <= 30 * 86400;
  const firstOrderAmountFen = firstOrderEligible ? faceAmountFen * 4n / 5n : null;
  const points = Math.max(0, Math.floor(input.contributionPoints ?? 0));
  const contributionEligible = points >= 100;
  const contributionAmountFen = contributionEligible ? (faceAmountFen - (faceAmountFen / 5n < BigInt(Math.floor(points / 100)) * 1000n ? faceAmountFen / 5n : BigInt(Math.floor(points / 100)) * 1000n)) : null;
  const candidates = [{ amount: faceAmountFen, type: '无' as const }, ...(firstOrderAmountFen === null ? [] : [{ amount: firstOrderAmountFen, type: '首单8折' as const }]), ...(contributionAmountFen === null ? [] : [{ amount: contributionAmountFen, type: '贡献分抵扣' as const }])];
  const selected = candidates.reduce((best, item) => item.amount < best.amount ? item : best);
  return { faceAmountFen, firstOrderAmountFen, contributionAmountFen, payableAmountFen: selected.amount, discountType: selected.type, firstOrderEligible, contributionEligible };
}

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
  mode: 'mock' | 'deepseek';
  status: 'SUCCEEDED' | 'DEGRADED';
  payload: Record<string, unknown>;
}

export interface LlmProvider {
  run(input: LlmRequest): Promise<LlmResponse>;
}

export class MockLlmProvider implements LlmProvider {
  async run(input: LlmRequest): Promise<LlmResponse> {
    if (input.task === 'rerank') {
      let candidates: Array<Record<string, unknown>> = [];
      try {
        const parsed = JSON.parse(input.input) as { candidates?: unknown };
        if (Array.isArray(parsed.candidates)) candidates = parsed.candidates as Array<Record<string, unknown>>;
      } catch {
        candidates = [];
      }
      const items = candidates.map((candidate, index) => ({
        teacherId: String(candidate.teacherId ?? ''),
        reason: index === 0 ? '匹配度较高，建议优先沟通' : '条件基本匹配，可进一步沟通',
        riskNotice: index === 0 ? '请通过平台核实资质并沟通' : null
      }));
      return {
        requestId: input.requestId,
        task: input.task,
        mode: 'mock',
        status: 'SUCCEEDED',
        payload: { source: 'mock', input: input.input, model: 'mock-llm-rerank-1.0', items }
      };
    }
    return {
      requestId: input.requestId,
      task: input.task,
      mode: 'mock',
      status: 'SUCCEEDED',
      payload: { source: 'mock', input: input.input }
    };
  }
}

export class DeepSeekLlmProvider implements LlmProvider {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = 'https://api.deepseek.com',
    private readonly model = 'deepseek-flash'
  ) {}

  async run(input: LlmRequest): Promise<LlmResponse> {
    const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: '你是家教撮合平台的候选精排器。只返回 JSON，不输出联系方式、手机号、邮箱或地址。JSON 格式必须是 {"items":[{"teacherId":"...","reason":"不超过30字","riskNotice":null}]}。候选 teacherId 必须原样保留。' },
          { role: 'user', content: input.input }
        ]
      })
    });
    if (!response.ok) return { requestId: input.requestId, task: input.task, mode: 'deepseek', status: 'DEGRADED', payload: { error: `HTTP_${response.status}` } };
    const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = body.choices?.[0]?.message?.content;
    if (!content) return { requestId: input.requestId, task: input.task, mode: 'deepseek', status: 'DEGRADED', payload: { error: 'EMPTY_RESPONSE' } };
    try {
      return { requestId: input.requestId, task: input.task, mode: 'deepseek', status: 'SUCCEEDED', payload: JSON.parse(content) as Record<string, unknown> };
    } catch {
      return { requestId: input.requestId, task: input.task, mode: 'deepseek', status: 'DEGRADED', payload: { error: 'INVALID_JSON', content } };
    }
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
