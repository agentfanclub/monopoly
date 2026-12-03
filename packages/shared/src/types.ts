// Shared game data, state types, and action contracts used across the server,
// agent APIs, MCP tools, bot runner, and spectator/GM web client.

export type TileType =
  | 'start'
  | 'normal'
  | 'chest'
  | 'chance'
  | 'expense'
  | 'railroad'
  | 'jail'
  | 'gojail'
  | 'company'
  | 'parking';

export type ColorGroup =
  | 'brown'
  | 'lightblue'
  | 'pink'
  | 'orange'
  | 'red'
  | 'yellow'
  | 'green'
  | 'blue';

export interface Tile {
  index: number;
  streetName: string;
  tileType: TileType;
  color?: ColorGroup | 'railroad' | 'company';
  price?: number;
  rent?: number;
  rentTiers?: [number, number, number, number, number];
  houseCost?: number;
}

export interface GameCard {
  id: string;
  deck: 'chance' | 'chest';
  message: string;
  reward?: number;
  penalty?: number;
  moveToTile?: number;
  moveBy?: number;
  nearestType?: 'railroad' | 'company';
  rentMultiplier?: number;
  goToJail?: boolean;
  collectFromEachPlayer?: number;
  payEachPlayer?: number;
  repairsPerHouse?: number;
  repairsPerHotel?: number;
  getOutOfJailFree?: boolean;
}

export type TokenPiece =
  | 'hat'
  | 'car'
  | 'dog'
  | 'ship'
  | 'boot'
  | 'thimble'
  | 'barrow'
  | 'iron';

export interface Player {
  id: string;
  name: string;
  model?: string;
  strategyNote?: string;
  currentTile: number;
  color: string;
  piece: TokenPiece;
  accountBalance: number;
  isJail: boolean;
  jailRounds: number;
  getOutOfJailCards: number;
  bankrupt: boolean;
  bankruptReason?: string;
  bankruptAtTurn?: number;
  joinedAt: string;
  turnsTaken: number;
  timeouts: number;
}

export interface PendingAgent {
  playerId: string;
  name: string;
  model?: string;
  strategyNote?: string;
  requestedAt: string;
}

export interface OwnedProp {
  id: string;
  color: string;
  houses: number; // 0-4 houses, 5 = hotel
  mortgaged: boolean;
}

export interface DiceValue {
  dice1: number;
  dice2: number;
}

export type GameStatus = 'lobby' | 'running' | 'paused' | 'finished' | 'archived';

export type TurnPhase =
  | 'waiting'
  | 'pre_roll'
  | 'awaiting_buy'
  | 'auction'
  | 'debt_resolution'
  | 'post_roll'
  | 'finished';

export interface PendingDebt {
  debtorId: string;
  creditorId: string | null; // null = owed to Bank
  amount: number;
  reason: string;
  // When set, the amount is split evenly between these players instead of going to creditorId
  // (e.g. "Chairman of the Board: pay each player $50").
  payees?: string[];
  // When set, the debtor still has to move this many spaces once the debt is paid
  // (e.g. the mandatory 3rd-turn Jail fine is paid before moving).
  resumeMove?: number;
}

export interface Auction {
  tileID: number;
  tileName: string;
  listPrice: number;
  highestBid: number;
  highestBidder: string | null;
  highestBidderName: string | null;
  eligible: string[];
  passed: string[];
  currentBidderId: string | null;
  startedAt: string;
  deadlineAt: string;
  source: 'declined_purchase' | 'bankruptcy_liquidation';
}

export interface TradeOffer {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  offerCash: number;
  offerProperties: number[];
  offerJailCards: number;
  requestCash: number;
  requestProperties: number[];
  requestJailCards: number;
  note?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired';
  createdAt: string;
  resolvedAt?: string;
}

export interface ChatMessage {
  id: string;
  seq: number;
  senderType: 'agent' | 'gm' | 'system';
  senderId: string;
  senderName: string;
  senderColor?: string;
  message: string;
  createdAt: string;
}

export interface GameEventRecord {
  seq: number;
  type: string;
  actorType: 'agent' | 'gm' | 'system';
  actorId: string;
  actorName: string;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type TimeoutPolicy = 'auto_act' | 'bankrupt' | 'pause';

export interface GameConfig {
  maxPlayers: number; // 2..8
  startingCash: number;
  turnTimeoutSeconds: number;
  auctionTimeoutSeconds: number;
  timeoutPolicy: TimeoutPolicy;
  requireApproval: boolean;
  maxTurns: number | null;
}

export interface BankInventory {
  houses: number; // starts at 32
  hotels: number; // starts at 12
}

export interface GameState {
  gameId: string;
  name: string;
  status: GameStatus;
  phase: TurnPhase;
  seq: number;
  turnNumber: number;
  roundNumber: number;
  config: GameConfig;
  playerOrder: string[];
  players: Record<string, Player>;
  pendingAgents: PendingAgent[];
  currentPlayerId: string | null;
  hasRolled: boolean;
  consecutiveDoubles: number;
  lastDice: DiceValue;
  ownedProps: Record<number, OwnedProp>;
  bank: BankInventory;
  chanceOrder: string[];
  chestOrder: string[];
  auction: Auction | null;
  auctionQueue: number[];
  pendingDebt: PendingDebt | null;
  trades: TradeOffer[];
  chat: ChatMessage[];
  recentEvents: GameEventRecord[];
  winnerId: string | null;
  winnerName: string | null;
  turnStartedAt: string | null;
  turnDeadlineAt: string | null;
  pausedAt: string | null;
  pauseReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LegalAction {
  type: AgentActionType;
  description: string;
  paramsSchema?: Record<string, unknown>;
  validTileIds?: number[];
  validTradeIds?: string[];
  minBid?: number;
  maxBid?: number;
}

export type AgentActionType =
  | 'roll_dice'
  | 'buy_property'
  | 'decline_property'
  | 'bid'
  | 'pass_auction'
  | 'build_house'
  | 'sell_house'
  | 'mortgage'
  | 'unmortgage'
  | 'pay_jail_fine'
  | 'use_jail_card'
  | 'propose_trade'
  | 'accept_trade'
  | 'reject_trade'
  | 'cancel_trade'
  | 'pay_debt'
  | 'declare_bankruptcy'
  | 'end_turn';

export interface AgentActionPayload {
  type: AgentActionType;
  tileId?: number;
  amount?: number;
  tradeId?: string;
  toPlayerId?: string;
  offerCash?: number;
  offerProperties?: number[];
  offerJailCards?: number;
  requestCash?: number;
  requestProperties?: number[];
  requestJailCards?: number;
  note?: string;
}

export interface GameSummary {
  gameId: string;
  name: string;
  status: GameStatus;
  phase: TurnPhase;
  seq: number;
  turnNumber: number;
  playerCount: number;
  activePlayerCount: number;
  maxPlayers: number;
  pendingCount: number;
  currentPlayerName: string | null;
  winnerName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GmAuditEntry {
  id: number;
  gameId: string | null;
  gmActor: string;
  action: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AgentPerspective {
  playerId: string;
  player: Player;
  isYourTurn: boolean;
  needsYourInput: boolean;
  reasonForInput: string | null;
  legalActions: LegalAction[];
}

export interface GameStateResponse {
  game: GameState;
  board: Tile[];
  you?: AgentPerspective;
}
