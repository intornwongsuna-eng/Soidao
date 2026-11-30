export type Tier = 'gold' | 'silver' | 'green';
export type BranchId = 'b1' | 'b3' | 'siam' | 'bangna';
export type DrawMode = 'stock' | 'weight' | 'percent';
export type CampaignStatus = 'draft' | 'live' | 'closed';
export type DrawStatus = 'committed' | 'revealed' | 'redeemed' | 'void';
export type DrawSource = 'web' | 'ticket';

export interface PacingPhase { startAt: number; share: number } // share = cumulative fraction of each gold prize released
export interface Pacing { enabled: boolean; phases: PacingPhase[]; dailyCapGold: number }
export interface StaffPin { id: string; name: string; pinHash: string }

export interface Campaign {
  id: string;
  name: string;
  startAt: number;
  endAt: number;
  minSpend: number;
  maxDrawsPerBill: number;
  drawMode: DrawMode;
  pacing: Pacing;
  visibleStars: number;
  permitNo: string;
  adApprovalNo: string;
  termsText: string;
  status: CampaignStatus;
  adminPinHash: string;
  staffPins: StaffPin[];
  showOdds: boolean;
  /** Show each prize's % chance to customers (off: list of prizes and counts only). */
  showRates?: boolean;
  /** Line under the title on the tree screen; empty = the standard sentence built from minSpend. */
  tagline?: string;
  rounds: Record<BranchId, number>;
}

export interface Branch { id: BranchId; name: string; code: string; color: string; order: number }

export interface CardTemplate { accent?: string; icon?: string; title?: string }

export interface Prize {
  id: string;
  name: string;
  tier: Tier;
  valueTHB: number;
  conditionText: string;
  validUntil: string; // ISO date yyyy-mm-dd
  weight: number;
  percent: number;
  cardImageId: string | null;
  template?: CardTemplate;
  active: boolean;
  order: number;
}

export interface Stock { prizeId: string; branchId: BranchId; initial: number; remaining: number }

export interface Draw {
  id: number;
  campaignId: string;
  branchId: BranchId;
  round: number;
  billNo: string;
  billNorm: string;
  billAmount: number;
  customerName: string;
  phoneLast4: string;
  staffId: string;
  prizeId: string;
  prizeName: string;
  prizeCode: string;
  tierAtDraw: Tier;
  valueAtDraw: number;
  probabilityAtDraw: number;
  randomValue: number | null;
  source: DrawSource;
  ticketNo: string;
  starSlot: number;
  status: DrawStatus;
  createdAt: number;
  revealedAt: number | null;
  redeemedAt: number | null;
  voidReason: string | null;
  deviceId: string;
  prevHash: string;
  hash: string;
}

export interface CardAsset { id: string; blob: Blob; width: number; height: number; createdAt: number }

export interface AuditLog {
  id: number;
  at: number;
  actor: string;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
  reason: string;
  prevHash: string;
  hash: string;
}

export interface Meta { key: string; value: unknown }

export interface DeviceConfig {
  deviceId: string;
  mode: 'branch' | 'demo';
  branchId: BranchId;
  source: DrawSource;
  soundOn: boolean;
  lastBackupAt: number | null;
  setupDone: boolean;
}
