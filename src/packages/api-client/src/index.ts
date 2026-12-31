export interface ApiResponse<T> {
  code: string;
  data: T;
  requestId: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown[];
  requestId?: string;
}

export interface TokenPair { accessToken: string; refreshToken: string; }
export interface AuthResult extends TokenPair { user: { id: string; role: string; status: string; createdAt: number }; }
export interface ChildProfile { id: string; displayName: string; ageScope: string; status: string; createdAt: number; }
export interface GuardianConsent { id: string; childProfileId: string; guardianUserId: string; textVersion: string; consentScope: Record<string, unknown>; status: string; confirmedAt: number; }
export interface RequirementDraft {
  id: string;
  parentId: string;
  childProfileId: string | null;
  guardianConsentId: string | null;
  guardianConsentVersion: string;
  learnerAgeScope: string;
  sourceType: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  detail?: string | null;
  subjectCode?: string | null;
  grade?: string | null;
  regionCode?: string | null;
  serviceMode?: string | null;
  listType?: string | null;
  hourlyRate?: number | null;
  sessionHours?: number | null;
  weeklyFreq?: number | null;
  totalSessions?: number | null;
}
export interface RequirementParseResult {
  draftId: string;
  mode: string;
  status: string;
  dictionaryVersions: { subjectCode: string; regionCode: string };
  fields: Record<string, unknown>;
}
export interface RequirementHallFilters {
  status?: '已发布';
  subjectCode?: string;
  regionCode?: string;
  grade?: string;
  serviceMode?: '上门' | '网络';
  listType?: '频课' | '次课';
}
export interface RequirementHallItem {
  id: string;
  status: string;
  subjectCode: string;
  subjectName: string;
  grade: string;
  regionCode: string;
  regionName: string;
  serviceMode: string;
  listType: string;
  hourlyRate: number | null;
  sessionHours: number;
  weeklyFreq: number;
  totalSessions: number;
  updatedAt: number;
}
export interface RequirementHallResult {
  items: RequirementHallItem[];
  total: number;
}

export interface TeacherListingReason {
  code: 'ACCOUNT_STATUS_ABNORMAL' | 'CERTIFICATION_NOT_APPROVED' | 'PROFILE_INCOMPLETE';
  message: string;
  missingFields?: string[];
}

export interface TeacherListingStatus {
  listed: boolean;
  reasons: TeacherListingReason[];
  accountStatus: string;
  certificationStatus: string;
  missingProfileFields: string[];
  missingProfileFieldLabels: string[];
}

export type ApplicationStatus = '待审' | '通过' | '拒绝' | '已撤回' | '已退出' | '已匹配他人' | '被指派';

export interface TeacherApplicationRequirement {
  id: string;
  status: string;
  subjectCode: string | null;
  subjectName: string | null;
  grade: string | null;
  regionCode: string | null;
  regionName: string | null;
  serviceMode: string | null;
  listType: string | null;
  hourlyRate: number | null;
  sessionHours: number | null;
  weeklyFreq: number | null;
  totalSessions: number | null;
}

export interface TeacherApplication {
  id: string;
  requirementId: string;
  teacherId: string;
  status: ApplicationStatus;
  quotedRate: number | null;
  message: string | null;
  rejectReason: string | null;
  createdAt: number;
  updatedAt: number;
  reviewedAt: number | null;
  requirement: TeacherApplicationRequirement;
}

export interface TeacherApplicationListResult {
  items: TeacherApplication[];
  total: number;
}
export interface AdminTeacherCertification { id: string; userId: string; realName: string; school: string; major: string; degree: string; status: string; createdAt: number; }
export interface AdminMatchRun { id: string; requirementId: string; status: string; candidateCount?: number; createdAt: number; }
export interface AdminChannelProfile { id: string; providerCode: string; environment: string; status: string; capabilities: Record<string, boolean>; }
export interface AdminTrialEvent { id: string; sessionId: string; eventType: string; actorRole: string; fromState?: string | null; toState?: string | null; createdAt: number; }

function createClientRequestId(prefix: string): string {
  const cryptoObject = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObject?.randomUUID) return `${prefix}-${cryptoObject.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export interface TokenStorage {
  getAccessToken(): string | null;
  getRefreshToken(): string | null;
  setTokens(tokens: TokenPair): void;
  clear(): void;
}

export class MemoryTokenStorage implements TokenStorage {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  getAccessToken() { return this.accessToken; }
  getRefreshToken() { return this.refreshToken; }
  setTokens(tokens: TokenPair) { this.accessToken = tokens.accessToken; this.refreshToken = tokens.refreshToken; }
  clear() { this.accessToken = null; this.refreshToken = null; }
}

export class BrowserTokenStorage implements TokenStorage {
  constructor(private readonly prefix: string) {}
  getAccessToken() { return window.localStorage.getItem(`${this.prefix}:accessToken`); }
  getRefreshToken() { return window.localStorage.getItem(`${this.prefix}:refreshToken`); }
  setTokens(tokens: TokenPair) {
    window.localStorage.setItem(`${this.prefix}:accessToken`, tokens.accessToken);
    window.localStorage.setItem(`${this.prefix}:refreshToken`, tokens.refreshToken);
  }
  clear() {
    window.localStorage.removeItem(`${this.prefix}:accessToken`);
    window.localStorage.removeItem(`${this.prefix}:refreshToken`);
  }
}

export class ApiClientError extends Error {
  constructor(public readonly status: number, public readonly body: ApiErrorBody) { super(body.message); }
}

export class ShiyuApiClient {
  constructor(private readonly baseUrl = '/api', private readonly storage: TokenStorage = new MemoryTokenStorage()) {}

  async health(): Promise<{ status: string }> { return this.request('/healthz', { method: 'GET' }, false); }

  async requestCode(phone: string): Promise<{ sent: boolean; expiresInSeconds: number }> {
    return this.request('/auth/request-code', { method: 'POST', body: JSON.stringify({ phone }) }, false);
  }

  async login(phone: string, code: string, role: '家长' | '教员', consent: { userAgreement: true; privacyPolicy: true; disclaimer: true }): Promise<AuthResult> {
    return this.authenticate('/auth/login', { phone, code, role, consent });
  }

  async register(phone: string, code: string, role: '家长' | '教员', consent: { userAgreement: true; privacyPolicy: true; disclaimer: true }): Promise<AuthResult> {
    return this.authenticate('/auth/register', { phone, code, role, consent });
  }

  async adminLogin(login: string, password: string, totpCode: string): Promise<TokenPair> {
    const result = await this.request<TokenPair>('/admin/login', { method: 'POST', body: JSON.stringify({ login, password, totpCode }) }, false);
    this.storage.setTokens(result);
    return result;
  }

  async listChildren(): Promise<ChildProfile[]> { return this.request('/children', { method: 'GET' }, false); }
  async createChild(displayName: string, ageScope: string): Promise<ChildProfile> { return this.request('/children', { method: 'POST', body: JSON.stringify({ displayName, ageScope }) }, false); }
  async createGuardianConsent(childId: string, textVersion: string, consentScope: Record<string, unknown>): Promise<GuardianConsent> { return this.request(`/children/${childId}/consents`, { method: 'POST', body: JSON.stringify({ textVersion, consentScope }) }, false); }
  async listGuardianConsents(childId: string): Promise<GuardianConsent[]> { return this.request(`/children/${childId}/consents`, { method: 'GET' }, false); }
  async listRequirementDrafts(): Promise<RequirementDraft[]> { return this.request('/requirements/drafts', { method: 'GET' }, false); }
  async listRequirements(): Promise<RequirementDraft[]> { return this.request('/requirements', { method: 'GET' }, false); }
  async createRequirementDraft(childProfileId: string, guardianConsentId: string, learnerAgeScope: string): Promise<RequirementDraft> { return this.request('/requirements/drafts', { method: 'POST', body: JSON.stringify({ childProfileId, guardianConsentId, learnerAgeScope }) }, false); }
  async parseRequirementDraft(draftId: string, text: string): Promise<RequirementParseResult> { return this.request(`/requirements/drafts/${draftId}/ai-parse`, { method: 'POST', body: JSON.stringify({ text }) }, false); }
  async updateRequirementDraft(draftId: string, fields: Record<string, unknown>): Promise<RequirementDraft> { return this.request(`/requirements/drafts/${draftId}`, { method: 'PATCH', body: JSON.stringify(fields) }, false); }
  async publishRequirementDraft(draftId: string): Promise<RequirementDraft> { return this.request(`/requirements/drafts/${draftId}/publish`, { method: 'POST', body: JSON.stringify({}) }, false); }
  async closeRequirement(requirementId: string): Promise<RequirementDraft> { return this.request(`/requirements/${requirementId}/close`, { method: 'POST', body: JSON.stringify({}) }, false); }
  async withdrawGuardianConsent(childId: string, consentId: string, reason: string): Promise<GuardianConsent> { return this.request(`/children/${childId}/consents/${consentId}/withdraw`, { method: 'POST', body: JSON.stringify({ reason }) }, false); }
  async listTeacherRequirementHall(filters: RequirementHallFilters = {}): Promise<RequirementHallResult> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== '') query.set(key, value);
    }
    const suffix = query.toString();
    return this.request(`/teacher/requirements/hall${suffix ? `?${suffix}` : ''}`, { method: 'GET' }, false);
  }

  async getTeacherListingStatus(): Promise<TeacherListingStatus> {
    return this.request('/teacher/listing-status', { method: 'GET' }, false);
  }

  async getAdminTeacherListingStatus(userId: string): Promise<TeacherListingStatus> {
    return this.request(`/admin/teachers/${userId}/listing-status`, { method: 'GET' }, false);
  }

  async listTeacherApplications(): Promise<TeacherApplicationListResult> {
    return this.request('/teacher/applications', { method: 'GET' }, false);
  }

  async applyToRequirement(requirementId: string, input: { quotedRate?: number | null; message?: string | null; clientRequestId?: string } = {}): Promise<TeacherApplication> {
    const body = { ...input, clientRequestId: input.clientRequestId ?? createClientRequestId('apply') };
    return this.request(`/teacher/requirements/${requirementId}/applications`, { method: 'POST', body: JSON.stringify(body) }, false);
  }

  async withdrawTeacherApplication(applicationId: string, clientRequestId = createClientRequestId('withdraw')): Promise<TeacherApplication> {
    return this.request(`/teacher/applications/${applicationId}/withdraw`, { method: 'POST', body: JSON.stringify({ clientRequestId }) }, false);
  }
  async listAdminTeacherCertifications(): Promise<AdminTeacherCertification[]> { return this.request('/admin/teacher-certifications', { method: 'GET' }, false); }
  async reviewAdminTeacherCertification(id: string, decision: '通过' | '拒绝', reason = ''): Promise<AdminTeacherCertification> { return this.request(`/admin/teacher-certifications/${id}/review`, { method: 'POST', body: JSON.stringify({ decision, reason }) }, false); }
  async listAdminMatchRuns(): Promise<AdminMatchRun[]> { return this.request('/admin/matches/runs', { method: 'GET' }, false); }
  async listAdminChannelProfiles(): Promise<AdminChannelProfile[]> { const result = await this.request<{ items: AdminChannelProfile[] }>('/admin/channel-profiles', { method: 'GET' }, false); return result.items; }
  async listAdminGrants(orgId: string): Promise<unknown[]> { const result = await this.request<{ items: unknown[] }>(`/admin/orgs/${orgId}/grants`, { method: 'GET' }, false); return result.items; }
  async listAdminTrialEvents(sessionId: string): Promise<AdminTrialEvent[]> { const result = await this.request<{ items: AdminTrialEvent[] }>(`/assignments/${sessionId}/events`, { method: 'GET' }, false); return result.items; }

  async exitTeacherApplicationCandidate(applicationId: string, clientRequestId = createClientRequestId('exit')): Promise<TeacherApplication> {
    return this.request(`/teacher/applications/${applicationId}/exit-candidate`, { method: 'POST', body: JSON.stringify({ clientRequestId }) }, false);
  }

  async reviewTeacherApplication(applicationId: string, decision: '通过' | '拒绝', reason: string | null = null, clientRequestId = createClientRequestId('review')): Promise<TeacherApplication> {
    return this.request(`/admin/applications/${applicationId}/review`, { method: 'POST', body: JSON.stringify({ clientRequestId, decision, reason }) }, false);
  }

  async logout(): Promise<void> {
    const refreshToken = this.storage.getRefreshToken();
    if (refreshToken) await this.request('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) }, false);
    this.storage.clear();
  }

  hasSession(): boolean { return Boolean(this.storage.getRefreshToken()); }

  async restoreSession(): Promise<boolean> {
    if (!this.storage.getRefreshToken()) return false;
    try {
      await this.refresh();
      return true;
    } catch {
      this.storage.clear();
      return false;
    }
  }

  private async authenticate(path: string, body: unknown): Promise<AuthResult> {
    const result = await this.request<AuthResult>(path, { method: 'POST', body: JSON.stringify(body) }, false);
    this.storage.setTokens(result);
    return result;
  }

  private async request<T>(path: string, init: RequestInit, retry: boolean): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    const accessToken = this.storage.getAccessToken();
    if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const body = await response.json() as ApiResponse<T> | ApiErrorBody;
    if (response.status === 401 && !retry && this.storage.getRefreshToken()) {
      await this.refresh();
      return this.request<T>(path, init, true);
    }
    if (!response.ok) throw new ApiClientError(response.status, body as ApiErrorBody);
    return (body as ApiResponse<T>).data;
  }

  private async refresh(): Promise<TokenPair> {
    const refreshToken = this.storage.getRefreshToken();
    if (!refreshToken) throw new ApiClientError(401, { code: 'UNAUTHORIZED', message: '登录状态已失效' });
    const result = await this.request<TokenPair>('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }) }, true);
    this.storage.setTokens(result);
    return result;
  }
}
