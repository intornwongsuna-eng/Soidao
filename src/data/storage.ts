import type { AuditLog, Branch, BranchId, Campaign, CardAsset, DeviceConfig, Draw, DrawSource, Prize, Stock } from './types';
import type { OddsResult } from '../engine/odds';

export interface DrawRequest {
  branchId: BranchId;
  billNo: string;
  billAmount: number;
  customerName: string;
  phoneLast4: string;
  staffId: string;
  starSlot: number;
  source: DrawSource;
  ticketPrizeId?: string;
  ticketNo?: string;
}

export type BlockCode = 'campaign_closed' | 'not_started' | 'ended' | 'dup_bill' | 'below_min' | 'no_stock' | 'clock' | 'ticket_empty' | 'demo' | 'offline';

export class DrawBlocked extends Error {
  constructor(public code: BlockCode, public info: Record<string, unknown> = {}) { super(code); }
}

export interface Eligibility {
  ok: boolean;
  code?: BlockCode;
  rights: number;
  used: number;
  history: Draw[];
  shortBy: number;
}

export interface ChainReport {
  ok: boolean;
  draws: number;
  audits: number;
  drawBreaks: number[];
  auditBreaks: number[];
  statusMismatch: number[];
  checkedAt: number;
}

export interface DrawFilter { branchId?: BranchId; day?: string; tier?: string; status?: string; q?: string; allRounds?: boolean }

export interface BackupFile {
  format: 'kvk-soi-dao-backup';
  version: 1;
  exportedAt: number;
  deviceId: string;
  tables: Record<string, unknown[]>;
}
export interface PrizeConfigFile {
  format: 'kvk-soi-dao-prizes';
  version: 1;
  exportedAt: number;
  campaign: Omit<Campaign, 'status' | 'rounds'>;
  prizes: Prize[];
  stock: { prizeId: string; branchId: BranchId; initial: number }[];
  cards: { id: string; width: number; height: number; createdAt: number; dataUrl: string }[];
}

/** Storage boundary: screens talk only to this, so a server-backed implementation (e.g. Supabase) can replace Dexie later. */
export interface Storage {
  init(): Promise<void>;
  getDevice(): Promise<DeviceConfig>;
  setDevice(patch: Partial<DeviceConfig>, actor?: string): Promise<DeviceConfig>;
  getCampaign(): Promise<Campaign>;
  updateCampaign(patch: Partial<Campaign>, actor: string, reason?: string): Promise<Campaign>;
  listBranches(): Promise<Branch[]>;
  listPrizes(): Promise<Prize[]>;
  savePrize(p: Prize, actor: string, reason?: string): Promise<void>;
  deletePrize(id: string, actor: string): Promise<void>;
  listStock(branchId?: BranchId): Promise<Stock[]>;
  setStockInitial(prizeId: string, branchId: BranchId, initial: number, actor: string, reason?: string): Promise<void>;
  odds(branchId: BranchId, now?: number): Promise<OddsResult>;
  checkEligibility(branchId: BranchId, billNo: string, amount: number): Promise<Eligibility>;
  performDraw(req: DrawRequest): Promise<Draw>;
  pendingReveal(): Promise<Draw | undefined>;
  /** Every committed-but-unopened draw of the same bill as the oldest one (a multi-open interrupted by a reload). */
  pendingReveals(): Promise<Draw[]>;
  markRevealed(id: number): Promise<void>;
  markRedeemed(id: number, actor: string): Promise<void>;
  voidDraw(id: number, reason: string, restoreStock: boolean, actor: string): Promise<void>;
  getDraw(id: number): Promise<Draw | undefined>;
  listDraws(f?: DrawFilter): Promise<Draw[]>;
  listAudit(): Promise<AuditLog[]>;
  audit(actor: string, action: string, target: string, before: unknown, after: unknown, reason?: string): Promise<void>;
  verifyChains(): Promise<ChainReport>;
  putCard(blob: Blob, width: number, height: number, id?: string): Promise<string>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  getCard(id: string): Promise<CardAsset | undefined>;
  exportBackup(): Promise<BackupFile>;
  importBackup(f: BackupFile, actor: string): Promise<void>;
  exportPrizeConfig(): Promise<PrizeConfigFile>;
  importPrizeConfig(f: PrizeConfigFile, actor: string): Promise<void>;
  resetBranch(branchId: BranchId, actor: string): Promise<void>;
  resetCampaign(actor: string): Promise<void>;
  /** Every branch to a new round with full stock (history kept as previous round). Status unchanged. */
  resetAll(actor: string): Promise<void>;
  wipeDevice(): Promise<void>;
  lastDrawAt(): Promise<number>;
}
