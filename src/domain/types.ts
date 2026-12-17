export const SERVICES = [
  { service: 'auth-api', region: 'ap-south-1' },
  { service: 'payments-api', region: 'ap-south-1' },
  { service: 'search', region: 'ap-southeast-1' },
  { service: 'notifications', region: 'ap-south-1' },
  { service: 'reports', region: 'eu-west-1' },
  { service: 'media-resize', region: 'us-east-1' },
  { service: 'web-gateway', region: 'ap-south-1' },
  { service: 'ledger', region: 'ap-south-1' },
] as const;

export const RULE_VERSION = 'usage-rules-v1';
export const PRICE_TOLERANCE = 0.10;
export const EXPECTED_DATES = Array.from({ length: 30 }, (_, index) =>
  `2026-10-${String(index + 1).padStart(2, '0')}`);

export interface CalendarDay {
  date: string;
  weekday: number;
  dayName: string;
  isWeekend: boolean;
}

export interface UsageValues {
  date: string | null;
  service: string | null;
  region: string | null;
  requests: number | null;
  errors: number | null;
  p95_ms: number | null;
  cost_usd: number | null;
}

export interface Eligibility {
  requests: boolean;
  errorRate: boolean;
  latency: boolean;
  cost: boolean;
}

export interface UsageRecord {
  id: string;
  sourceIndex: number;
  original: unknown;
  effective: UsageValues;
  calendar: CalendarDay | null;
  duplicateOf: string | null;
  identityResolved: boolean;
  eligibility: Eligibility;
  issueIds: string[];
  review?: {
    scopeService: string | null;
    baselineContributor: boolean;
    entryExcluded: boolean;
    dateExcluded: boolean;
    undoHold: boolean;
  };
}

export interface Correction {
  id: string;
  recordId: string;
  field: 'cost_usd' | 'service' | 'contribution';
  before: unknown;
  after: unknown;
  reason: string;
  state: 'applied' | 'undone';
}

export interface DataIssue {
  id: string;
  rule: string;
  ruleVersion: string;
  category: 'validation' | 'pricing' | 'identity' | 'duplicate' | 'coverage' | 'ordering';
  severity: 'info' | 'warning' | 'error';
  description: string;
  recordIds: string[];
  affectedFields: string[];
  calendar: CalendarDay | null;
  originalService: string | null;
  effectiveService: string | null;
  region: string | null;
  detectedAt: string;
  reviewState: 'awaiting-acknowledgement' | 'unresolved' | 'informational' | 'acknowledged';
  correction: Correction | null;
  evidence: Record<string, unknown>;
  metricImpact: string;
}

export interface PriceReference {
  id: string;
  service: string;
  region: string;
  recordIds: string[];
  sampleCount: number;
  usdPer1000: number;
  minimum: number;
  maximum: number;
  tolerance: number;
}

export interface Dataset {
  sourceRevision: string;
  ruleVersion: string;
  referenceVersion: string;
  detectedAt: string;
  status: 'ready' | 'invalid';
  records: UsageRecord[];
  issues: DataIssue[];
  priceReferences: PriceReference[];
  review?: { excludedDates: string[]; excludedEntryIds: string[]; heldRecordIds: string[] };
}

export interface MetricFilters {
  service?: string;
  days?: 'all' | 'weekdays' | 'weekends';
}
