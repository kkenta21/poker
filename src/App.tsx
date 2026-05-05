import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent, ReactNode, TouchEvent as ReactTouchEvent } from 'react'
import { doc, getDoc, onSnapshot, runTransaction, setDoc, serverTimestamp } from 'firebase/firestore'
import { Hand } from 'pokersolver'
import './App.css'
import { db, firebaseEnabled } from './firebase'

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext
  }
}

type RankColor =
  | 'white'
  | 'blue'
  | 'green'
  | 'yellow'
  | 'orange'
  | 'red'
  | 'purple'
  | 'gold'
  | 'silver'
  | 'black'

type User = {
  id: string
  username: string
  passcodeHash: string
  avatar: string
  rank: RankColor
  chips: number
  recoveryStars?: number
  recoveryCheckpoint?: number
  friends: string[]
  incomingRequests: string[]
  outgoingRequests: string[]
  isAdmin?: boolean
}

type AccessStatus = 'pending' | 'approved' | 'blocked'

type AccessRequest = {
  deviceId: string
  name: string
  status: AccessStatus
  requestedAt: number
  reviewedAt?: number
  userAgent: string
  platform: string
  language: string
}

type CashSettings = {
  maxPlayers: number
  smallBlind: number
  bigBlind: number
  ante: number
  roomName: string
  roomPassword: string
}

type TournamentSettings = {
  maxPlayers: number
  startingChips: number
  initialSmallBlind: number
  initialBigBlind: number
  levelMultiplier: number
  maxLevel: number
  levelMinutes: number
  roomName: string
  roomPassword: string
}

type Room = {
  id: string
  hostId: string
  mode: 'cash' | 'tournament' | 'test'
  status: 'waiting' | 'playing' | 'finished'
  createdAt?: number
  endAfterHand?: boolean
  players: string[]
  participantIds?: string[]
  settings: CashSettings | TournamentSettings
  game?: GameState
}

type GamePhase = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'complete'
type GameAction = 'fold' | 'check' | 'call' | 'raise' | 'allIn'

type PlayerStatus = 'active' | 'folded' | 'allIn' | 'out'

type GamePlayer = {
  userId: string
  seatIndex: number
  stack: number
  startingStack: number
  holeCards: string[]
  bet: number
  committed: number
  status: PlayerStatus
  lastAction?: GameAction
}

type GameState = {
  handId: string
  handNumber: number
  startedAt: number
  turnStartedAt: number
  pendingAdvanceAt?: number
  completedAt?: number
  phase: GamePhase
  deck: string[]
  communityCards: string[]
  pot: number
  dealerIndex: number
  smallBlindIndex: number
  bigBlindIndex: number
  currentTurnIndex: number
  currentBet: number
  lastRaiseAmount: number
  level: number
  levelStartedAt: number
  smallBlind: number
  bigBlind: number
  ante: number
  actedPlayerIds: string[]
  winnerIds: string[]
  handSummary: string
  log: string[]
  players: GamePlayer[]
  payouts?: Record<string, number>
}

type Screen =
  | 'accessRequest'
  | 'login'
  | 'register'
  | 'home'
  | 'adminHome'
  | 'adminUsers'
  | 'adminGames'
  | 'adminAccess'
  | 'create'
  | 'cash'
  | 'tournament'
  | 'join'
  | 'lobby'
  | 'friends'
  | 'addFriend'
  | 'game'

const STORAGE_KEY = 'poker-app-state-v1'
const DEVICE_ID_KEY = 'poker-device-id-v1'
const FIRESTORE_STATE_PATH = ['pokerRooms', 'main'] as const
const APP_VERSION = 'v0.7.2'
const INITIAL_CHIPS = 50000
const RANK_STEP_CHIPS = 100000
const BLACK_KING_CHIPS = 900000
const RECOVERY_CLEAR_CHIPS = 50000
const TURN_SECONDS = 30
const TURN_TIMEOUT_MS = TURN_SECONDS * 1000
const TURN_TIMEOUT_GRACE_MS = 750
const ranks: RankColor[] = [
  'white',
  'blue',
  'green',
  'yellow',
  'orange',
  'red',
  'purple',
  'silver',
  'gold',
  'black',
]
const rankLabels: Record<RankColor, string> = {
  white: 'ホワイトビギナー',
  blue: 'ブルールーキー',
  green: 'グリーンベッター',
  yellow: 'イエロードロー',
  orange: 'オレンジレイザー',
  red: 'レッドシャーク',
  purple: 'パープルハイローラー',
  silver: 'シルバーマスター',
  gold: 'ゴールドロイヤル',
  black: 'ブラックキング',
}

const defaultAvatar =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"%3E%3Crect width="160" height="160" fill="%23283448"/%3E%3Ccircle cx="80" cy="64" r="34" fill="%23f7cfa2"/%3E%3Cpath d="M26 146c7-34 30-51 54-51s47 17 54 51" fill="%234ecdc4"/%3E%3C/svg%3E'

const demoUsers: User[] = [
  {
    id: 'FRD-1001',
    username: 'mika',
    passcodeHash: '0ffe1abd1a08215353c233d6e009613e95eec4253832a761af28ff37ac5a150c',
    avatar: defaultAvatar,
    rank: 'gold',
    chips: 52000,
    friends: ['FRD-1002'],
    incomingRequests: [],
    outgoingRequests: [],
  },
  {
    id: 'FRD-1002',
    username: 'ren',
    passcodeHash: 'edee29f882543b956620b26d0ee0e7e950399b1c4222f5de05e06425b4c995e9',
    avatar: defaultAvatar,
    rank: 'yellow',
    chips: 84500,
    friends: ['FRD-1001'],
    incomingRequests: [],
    outgoingRequests: [],
  },
]

const adminUser: User = {
  id: 'ADMIN-0001',
  username: '管理者',
  passcodeHash: '312433c28349f63c4f387953ff337046e794bea0f9b9ebfcb08e90046ded9c76',
  avatar: defaultAvatar,
  rank: 'black',
  chips: INITIAL_CHIPS,
  friends: [],
  incomingRequests: [],
  outgoingRequests: [],
  isAdmin: true,
}

type PersistedState = {
  users: User[]
  rooms: Room[]
  accessRequests: AccessRequest[]
  approvedDeviceIds: string[]
  currentUserId: string | null
}

type SharedState = {
  users: User[]
  rooms: Room[]
  accessRequests?: AccessRequest[]
  approvedDeviceIds?: string[]
}

type LegacyUser = User & {
  passcode?: string
}

type NumericInputValue = number | ''

type CashSettingsDraft = Omit<CashSettings, 'maxPlayers' | 'smallBlind' | 'bigBlind' | 'ante'> & {
  maxPlayers: NumericInputValue
  smallBlind: NumericInputValue
  bigBlind: NumericInputValue
  ante: NumericInputValue
}

type TournamentSettingsDraft = Omit<
  TournamentSettings,
  | 'maxPlayers'
  | 'startingChips'
  | 'initialSmallBlind'
  | 'initialBigBlind'
  | 'levelMultiplier'
  | 'maxLevel'
  | 'levelMinutes'
> & {
  maxPlayers: NumericInputValue
  startingChips: NumericInputValue
  initialSmallBlind: NumericInputValue
  initialBigBlind: NumericInputValue
  levelMultiplier: NumericInputValue
  maxLevel: NumericInputValue
  levelMinutes: NumericInputValue
}

const emptyCashSettings: CashSettingsDraft = {
  maxPlayers: 6,
  smallBlind: 100,
  bigBlind: 200,
  ante: '',
  roomName: '',
  roomPassword: '',
}

const emptyTournamentSettings: TournamentSettingsDraft = {
  maxPlayers: 8,
  startingChips: 30000,
  initialSmallBlind: 100,
  initialBigBlind: 200,
  levelMultiplier: 2,
  maxLevel: 10,
  levelMinutes: 5,
  roomName: '',
  roomPassword: '',
}

function getDeviceId() {
  const existing = localStorage.getItem(DEVICE_ID_KEY)

  if (existing) return existing

  const deviceId = makeId('DEV')

  localStorage.setItem(DEVICE_ID_KEY, deviceId)
  return deviceId
}

function ensureAdminUser(users: User[]) {
  const hasAdmin = users.some((user) => user.id === adminUser.id || user.username === adminUser.username)

  return hasAdmin
    ? users.map((user) =>
        user.id === adminUser.id || user.username === adminUser.username
          ? { ...adminUser, ...user, id: adminUser.id, username: adminUser.username, isAdmin: true }
          : user,
      )
    : [...users, adminUser]
}

function normalizeState(state: Partial<PersistedState>, approveCurrentDevice = false): PersistedState {
  const deviceId = getDeviceId()
  const approvedDeviceIds = [...new Set([...(state.approvedDeviceIds ?? []), ...(approveCurrentDevice ? [deviceId] : [])])]
  const rooms = (state.rooms ?? []).map((room) => ({
    ...room,
    createdAt: room.createdAt ?? room.game?.startedAt ?? Date.now(),
    participantIds: [...new Set([...(room.participantIds ?? []), ...room.players])],
  }))

  return {
    users: ensureAdminUser(state.users ?? demoUsers).map((user) => {
      if (user.isAdmin) return user

      const recoveryStars = Math.max(0, user.recoveryStars ?? 0)

      return {
        ...user,
        rank: rankForChipBalance(user.chips),
        recoveryStars,
        recoveryCheckpoint: recoveryStars > 0 ? user.recoveryCheckpoint ?? INITIAL_CHIPS : undefined,
      }
    }),
    rooms,
    accessRequests: state.accessRequests ?? [],
    approvedDeviceIds,
    currentUserId: state.currentUserId ?? null,
  }
}

function pruneRooms(rooms: Room[]) {
  const sorted = [...rooms].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  const activeRooms = sorted.filter((room) => room.status !== 'finished')
  const finishedRooms = sorted.filter((room) => room.status === 'finished').slice(0, 20)

  return [...activeRooms, ...finishedRooms]
}

function isDeviceApproved(state: PersistedState, deviceId = getDeviceId()) {
  const request = state.accessRequests.find((entry) => entry.deviceId === deviceId)

  return state.approvedDeviceIds.includes(deviceId) && request?.status !== 'blocked'
}

function loadState(): PersistedState {
  const saved = localStorage.getItem(STORAGE_KEY)

  if (!saved) {
    return normalizeState({
      users: demoUsers,
      rooms: [],
      currentUserId: null,
    })
  }

  try {
    return normalizeState(JSON.parse(saved) as Partial<PersistedState>, true)
  } catch {
    return normalizeState({
      users: demoUsers,
      rooms: [],
      currentUserId: null,
    }, true)
  }
}

function toSharedState(state: PersistedState): SharedState {
  return {
    users: state.users.map((user) => {
      const { passcode: _legacyPasscode, ...safeUser } = user as LegacyUser

      void _legacyPasscode
      return safeUser
    }),
    rooms: state.rooms,
    accessRequests: state.accessRequests,
    approvedDeviceIds: state.approvedDeviceIds,
  }
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as T
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entryValue]) => entryValue !== undefined)
        .map(([key, entryValue]) => [key, stripUndefined(entryValue)]),
    ) as T
  }

  return value
}


function makeId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
}

async function hashPasscode(passcode: string) {
  const encoded = new TextEncoder().encode(passcode)
  const digest = await crypto.subtle.digest('SHA-256', encoded)

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function money(amount: number) {
  return `$${amount.toLocaleString()}`
}

function rankForChipBalance(chips: number) {
  if (chips < RANK_STEP_CHIPS) return 'white'

  const cappedChips = Math.min(chips, BLACK_KING_CHIPS)
  const rankIndex = Math.floor(cappedChips / RANK_STEP_CHIPS)

  return ranks[Math.min(ranks.length - 1, rankIndex)] ?? 'white'
}

function blackKingStarCount(chips: number) {
  return Math.max(0, Math.floor((chips - BLACK_KING_CHIPS) / RANK_STEP_CHIPS))
}

function formatDateTime(timestamp: number) {
  return new Date(timestamp).toLocaleString('ja-JP', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function initialScreenForState(state: PersistedState): Screen {
  const currentUser = state.users.find((user) => user.id === state.currentUserId)

  if (!isDeviceApproved(state)) return 'accessRequest'
  if (currentUser?.isAdmin) return 'adminHome'
  if (currentUser) return 'home'

  return 'login'
}

function displayCard(card: string) {
  const rank = card.slice(0, -1)
  const suit = card.slice(-1)
  const suitLabels: Record<string, string> = {
    s: '♠',
    h: '♥',
    d: '♦',
    c: '♣',
  }

  return `${rank}${suitLabels[suit] ?? suit}`
}

function roleForSeat(game: GameState, seatIndex: number) {
  if (seatIndex === game.smallBlindIndex) return 'SB'
  if (seatIndex === game.bigBlindIndex) return 'BB'
  if (seatIndex === game.dealerIndex) return 'BTN'

  return ''
}

function roleClass(role: string) {
  if (role === 'SB') return 'role-sb'
  if (role === 'BB') return 'role-bb'
  if (role === 'BTN') return 'role-btn'

  return 'role-seat'
}

function translateHandRank(name: string) {
  const map: Record<string, string> = {
    'High Card': 'ハイカード',
    'Pair': 'ワンペア',
    'Two Pair': 'ツーペア',
    'Three of a Kind': 'スリーカード',
    'Straight': 'ストレート',
    'Flush': 'フラッシュ',
    'Full House': 'フルハウス',
    'Four of a Kind': 'フォーカード',
    'Straight Flush': 'ストレートフラッシュ',
    'Royal Flush': 'ロイヤルフラッシュ',
  }
  return map[name] || name
}

function solveHandLabel(cards: string[]) {
  if (cards.length < 5) return null

  try {
    return translateHandRank(Hand.solve(cards).name)
  } catch {
    return null
  }
}

function solverCardId(card: { value?: string; suit?: string }) {
  const value = card.value === '10' ? 'T' : card.value

  return value && card.suit ? `${value}${card.suit}` : ''
}

function bestHandCardSet(cards: string[]) {
  if (cards.length < 5) return new Set<string>()

  try {
    const solved = Hand.solve(cards) as Hand & {
      cards?: Array<{ value?: string; suit?: string }>
    }

    return new Set(
      (solved.cards ?? [])
        .map(solverCardId)
        .filter(Boolean),
    )
  } catch {
    return new Set<string>()
  }
}

type SoundKind = 'action' | 'allIn' | 'deal' | 'flop' | 'fold' | 'loss' | 'turn' | 'river' | 'win'

let audioContext: AudioContext | null = null

function playPokerSound(kind: SoundKind) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext

  if (!AudioContextClass) return
  audioContext ??= new AudioContextClass()

  if (audioContext.state === 'suspended') {
    audioContext.resume().catch(() => undefined)
  }

  const now = audioContext.currentTime
  const patterns: Record<SoundKind, number[]> = {
    action: [520],
    allIn: [110, 82, 660, 880, 1320],
    deal: [360, 460],
    flop: [420, 500, 580],
    fold: [300, 220],
    loss: [260, 180, 130],
    turn: [640],
    river: [720],
    win: [560, 700, 880],
  }

  patterns[kind].forEach((frequency, index) => {
    const start = now + index * 0.07
    const oscillator = audioContext!.createOscillator()
    const gain = audioContext!.createGain()

    oscillator.type = kind === 'allIn' ? 'sawtooth' : kind === 'win' ? 'triangle' : kind === 'loss' ? 'square' : 'sine'
    oscillator.frequency.setValueAtTime(frequency, start)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(kind === 'allIn' ? 0.12 : kind === 'win' ? 0.08 : 0.045, start + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + (kind === 'allIn' ? 0.2 : 0.12))
    oscillator.connect(gain)
    gain.connect(audioContext!.destination)
    oscillator.start(start)
    oscillator.stop(start + (kind === 'allIn' ? 0.22 : 0.14))
  })
}

function ChipPile({
  amount,
  className = '',
  style,
  hideAmount = false,
}: {
  amount: number
  className?: string
  style?: CSSProperties
  hideAmount?: boolean
}) {
  const visibleChips = Math.min(8, Math.max(1, Math.ceil(amount / 1000)))

  if (amount <= 0) return null

  return (
    <span className={`chip-pile ${className}`} style={style} aria-label={`chips ${amount}`}>
      {Array.from({ length: visibleChips }).map((_, index) => (
        <span
          className="chip-disc"
          style={{ '--chip-index': index } as CSSProperties}
          key={index}
        />
      ))}
      {!hideAmount && <span className="chip-amount">{money(amount)}</span>}
    </span>
  )
}

function cardClass(card: string) {
  return card.endsWith('h') || card.endsWith('d') ? 'red-card' : 'black-card'
}

function getBlindConfig(room: Room, level = 1) {
  if (room.mode === 'cash' || room.mode === 'test') {
    const settings = room.settings as CashSettings

    return {
      smallBlind: settings.smallBlind,
      bigBlind: settings.bigBlind,
      ante: settings.ante,
    }
  }

  const settings = room.settings as TournamentSettings
  const effectiveLevel = Math.min(Math.max(1, level), settings.maxLevel)
  const multiplier = settings.levelMultiplier ** (effectiveLevel - 1)
  const bigBlind = Math.round(settings.initialBigBlind * multiplier)

  return {
    smallBlind: Math.round(settings.initialSmallBlind * multiplier),
    bigBlind,
    ante: bigBlind,
  }
}

function createDeck() {
  const ranksInDeck = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
  const suits = ['s', 'h', 'd', 'c']

  return ranksInDeck.flatMap((rank) => suits.map((suit) => `${rank}${suit}`))
}

function shuffleDeck(deck: string[]) {
  const shuffled = [...deck]

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }

  return shuffled
}

function findNextSeatIndex(
  players: GamePlayer[],
  currentIndex: number,
  canUseSeat: (player: GamePlayer) => boolean,
) {
  if (players.length === 0) return null

  for (let offset = 1; offset <= players.length; offset += 1) {
    const index = (currentIndex + offset) % players.length
    const player = players[index]

    if (player && canUseSeat(player)) return index
  }

  return null
}

function nextPlayableSeatIndex(players: GamePlayer[], currentIndex: number) {
  return (
    findNextSeatIndex(players, currentIndex, (player) => player.stack > 0 && player.status !== 'out') ??
    currentIndex
  )
}

function activeContenders(players: GamePlayer[]) {
  return players.filter((player) => player.status !== 'folded' && player.status !== 'out')
}

function canTakeTurn(player: GamePlayer) {
  return player.status === 'active' && player.stack > 0
}

function canContinueBetting(players: GamePlayer[]) {
  return players.filter(canTakeTurn).length >= 2
}

function needsAction(
  player: GamePlayer,
  currentBet: number,
  actedPlayerIds: Set<string>,
  canStillBetOrRaise: boolean,
) {
  if (!canTakeTurn(player)) return false

  return player.bet < currentBet || (canStillBetOrRaise && !actedPlayerIds.has(player.userId))
}

function nextActionSeatIndex(game: GameState, currentIndex: number) {
  const actedPlayerIds = new Set(game.actedPlayerIds)
  const canStillBetOrRaise = canContinueBetting(game.players)

  return findNextSeatIndex(game.players, currentIndex, (player) =>
    needsAction(player, game.currentBet, actedPlayerIds, canStillBetOrRaise),
  )
}

function firstActionSeatIndex(game: GameState) {
  const startIndex = game.phase === 'preflop' ? game.bigBlindIndex : game.dealerIndex

  return nextActionSeatIndex(game, startIndex)
}

function firstLiveSeatIndex(players: GamePlayer[], currentIndex: number) {
  return findNextSeatIndex(players, currentIndex, (player) => player.status !== 'out' && player.status !== 'folded')
}

function createGameState(room: Room, users: User[], previousGame?: GameState) {
  const deck = shuffleDeck(createDeck())
  const now = Date.now()
  const previousLevel = previousGame?.level ?? 1
  const previousLevelStartedAt = previousGame?.levelStartedAt ?? now
  const tournamentSettings =
    room.mode === 'tournament' ? (room.settings as TournamentSettings) : null
  const shouldLevelUp =
    Boolean(previousGame && tournamentSettings) &&
    now - previousLevelStartedAt >= (tournamentSettings?.levelMinutes ?? 1) * 60_000
  const level =
    tournamentSettings && shouldLevelUp
      ? Math.min(previousLevel + 1, tournamentSettings.maxLevel)
      : previousLevel
  const levelStartedAt = level === previousLevel ? previousLevelStartedAt : now
  const { smallBlind, bigBlind, ante } = getBlindConfig(room, level)
  let pot = 0

  const players: GamePlayer[] = room.players.map((userId, seatIndex) => {
    const user = users.find((candidate) => candidate.id === userId)
    const previousPlayer = previousGame?.players.find((candidate) => candidate.userId === userId)
    const stack =
      previousPlayer && room.mode === 'tournament'
        ? previousPlayer.stack
        : room.mode === 'tournament'
        ? (room.settings as TournamentSettings).startingChips
        : Math.max(user?.chips ?? INITIAL_CHIPS, 0)

    return {
      userId,
      seatIndex,
      stack,
      startingStack: stack,
      holeCards: [deck.pop()!, deck.pop()!],
      bet: 0,
      committed: 0,
      status: stack > 0 ? ('active' as const) : ('out' as const),
    }
  })
  const playablePlayers = players.filter((player) => player.stack > 0)
  const fallbackDealerIndex = playablePlayers[0]?.seatIndex ?? 0
  const dealerIndex = previousGame
    ? nextPlayableSeatIndex(players, previousGame.dealerIndex)
    : fallbackDealerIndex
  const smallBlindIndex =
    playablePlayers.length === 2 ? dealerIndex : nextPlayableSeatIndex(players, dealerIndex)
  const bigBlindIndex = nextPlayableSeatIndex(players, smallBlindIndex)

  const payToPot = (playerIndex: number, amount: number) => {
    const player = players[playerIndex]
    if (!player || player.status === 'out') return
    const paid = Math.min(player.stack, amount)

    player.stack -= paid
    pot += paid

    if (player.stack === 0 && player.status === 'active') {
      player.status = 'allIn'
    }
  }

  const postBlind = (playerIndex: number, amount: number) => {
    const player = players[playerIndex]
    if (!player || player.status === 'out') return
    const paid = Math.min(player.stack, amount)

    player.stack -= paid
    player.bet += paid
    player.committed += paid

    if (player.stack === 0 && player.status === 'active') {
      player.status = 'allIn'
    }
  }

  if (ante > 0) {
    payToPot(bigBlindIndex, ante)
  }

  postBlind(smallBlindIndex, smallBlind)
  postBlind(bigBlindIndex, bigBlind)

  const currentBet = Math.max(players[smallBlindIndex].bet, players[bigBlindIndex].bet)
  const currentTurnIndex =
    findNextSeatIndex(players, bigBlindIndex, (player) =>
      needsAction(player, currentBet, new Set(), canContinueBetting(players)),
    ) ?? nextPlayableSeatIndex(players, bigBlindIndex)

  return {
    handId: makeId('HAND'),
    handNumber: (previousGame?.handNumber ?? 0) + 1,
    startedAt: now,
    turnStartedAt: now,
    phase: 'preflop' as const,
    deck,
    communityCards: [],
    pot,
    dealerIndex,
    smallBlindIndex,
    bigBlindIndex,
    currentTurnIndex,
    currentBet,
    lastRaiseAmount: bigBlind,
    level,
    levelStartedAt,
    smallBlind,
    bigBlind,
    ante,
    actedPlayerIds: [],
    winnerIds: [],
    handSummary: '',
    log: [
      `Hand ${(previousGame?.handNumber ?? 0) + 1}: Level ${level} / SB ${money(smallBlind)} / BB ${money(bigBlind)} / Ante ${money(ante)}`,
    ],
    players,
  }
}

function normalizeUserChips(user: User, nextChips: number) {
  const recoveryStars = Math.max(0, user.recoveryStars ?? 0)

  if (nextChips <= 0) {
    return {
      ...user,
      rank: rankForChipBalance(INITIAL_CHIPS),
      chips: INITIAL_CHIPS,
      recoveryStars: recoveryStars + 1,
      recoveryCheckpoint: INITIAL_CHIPS,
    }
  }

  let nextRecoveryStars = recoveryStars
  let recoveryCheckpoint = user.recoveryCheckpoint ?? INITIAL_CHIPS

  if (nextRecoveryStars > 0 && nextChips - recoveryCheckpoint >= RECOVERY_CLEAR_CHIPS) {
    const clearedStars = Math.floor((nextChips - recoveryCheckpoint) / RECOVERY_CLEAR_CHIPS)

    nextRecoveryStars = Math.max(0, nextRecoveryStars - clearedStars)
    recoveryCheckpoint += clearedStars * RECOVERY_CLEAR_CHIPS
  }

  return {
    ...user,
    chips: nextChips,
    rank: rankForChipBalance(nextChips),
    recoveryStars: nextRecoveryStars,
    recoveryCheckpoint: nextRecoveryStars > 0 ? recoveryCheckpoint : undefined,
  }
}

function createTestUsers(currentUser: User) {
  return Array.from({ length: 4 }, (_, index): User => {
    const chips = INITIAL_CHIPS + (index + 1) * 15000

    return {
      id: `TEST-${currentUser.id}-${index + 1}`,
      username: ['テストA', 'テストB', 'テストC', 'テストD'][index] ?? `テスト${index + 1}`,
      passcodeHash: '',
      avatar: defaultAvatar,
      rank: rankForChipBalance(chips),
      chips,
      recoveryStars: 0,
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
    }
  })
}

function settleCashGameUsers(users: User[], game: GameState) {
  if (game.phase !== 'complete') return users

  return users.map((user) => {
    const player = game.players.find((candidate) => candidate.userId === user.id)

    if (!player) return user

    return normalizeUserChips(user, player.stack)
  })
}

function settleCashRoomAfterHand(room: Room, users: User[], game: GameState) {
  const settledUsers = settleCashGameUsers(users, game)
  const bustedPlayerIds = new Set(
    game.players.filter((player) => player.stack <= 0).map((player) => player.userId),
  )
  const remainingPlayers = room.players.filter((userId) => !bustedPlayerIds.has(userId))
  const hostId = remainingPlayers.includes(room.hostId) ? room.hostId : remainingPlayers[0] ?? room.hostId

  return {
    users: settledUsers,
    room: {
      ...room,
      hostId,
      players: remainingPlayers,
    },
  }
}

function nextHandPlayableCount(room: Room, users: User[]) {
  if (room.mode === 'tournament' && room.game) {
    const settings = room.settings as TournamentSettings

    return room.players.filter((userId) => {
      const gamePlayer = room.game?.players.find((player) => player.userId === userId)
      const user = users.find((candidate) => candidate.id === userId)

      return gamePlayer ? gamePlayer.stack > 0 : Boolean(user) && settings.startingChips > 0
    }).length
  }

  return room.players.filter((userId) => {
    const user = users.find((candidate) => candidate.id === userId)

    return (user?.chips ?? 0) > 0
  }).length
}

function tournamentChampionId(room: Room) {
  if (room.mode !== 'tournament' || !room.game) return null

  const remaining = room.game.players.filter((player) => player.stack > 0)

  return remaining.length === 1 ? remaining[0].userId : null
}

function revealCards(game: GameState, count: number) {
  return {
    ...game,
    communityCards: [...game.communityCards, ...game.deck.slice(0, count)],
    deck: game.deck.slice(count),
  }
}

function finishWithSingleWinner(game: GameState) {
  const collectedGame = collectStreetBets(game)
  const winner = activeContenders(collectedGame.players)[0]

  if (!winner) return game

  const players = collectedGame.players.map((player) =>
    player.userId === winner.userId ? { ...player, stack: player.stack + collectedGame.pot } : player,
  )

  const payouts: Record<string, number> = { [winner.userId]: collectedGame.pot }

  return {
    ...collectedGame,
    phase: 'complete' as const,
    completedAt: Date.now(),
    pot: 0,
    payouts,
    players,
    winnerIds: [winner.userId],
    handSummary: '他のプレイヤーが全員フォールド',
    log: [...game.log, 'フォールドにより勝者が確定しました。'],
  }
}

function buildSidePots(players: GamePlayer[], deadPot = 0) {
  const levels = [...new Set(players.map((player) => player.committed ?? 0).filter((amount) => amount > 0))]
    .sort((first, second) => first - second)
  let previousLevel = 0

  const sidePots = levels
    .map((level) => {
      const contributors = players.filter((player) => (player.committed ?? 0) >= level)
      const amount = (level - previousLevel) * contributors.length
      const eligiblePlayerIds = contributors
        .filter((player) => player.status !== 'folded' && player.status !== 'out')
        .map((player) => player.userId)

      previousLevel = level

      return {
        amount,
        eligiblePlayerIds,
      }
    })
    .filter((pot) => pot.amount > 0 && pot.eligiblePlayerIds.length > 0)

  if (deadPot > 0) {
    const eligiblePlayerIds = activeContenders(players).map((player) => player.userId)

    if (sidePots[0]) {
      sidePots[0] = {
        ...sidePots[0],
        amount: sidePots[0].amount + deadPot,
        eligiblePlayerIds: [...new Set([...sidePots[0].eligiblePlayerIds, ...eligiblePlayerIds])],
      }
    } else if (eligiblePlayerIds.length > 0) {
      sidePots.push({ amount: deadPot, eligiblePlayerIds })
    }
  }

  return sidePots
}

function showdown(game: GameState) {
  const contenders = activeContenders(game.players)
  const solved = contenders.map((player) => ({
    userId: player.userId,
    hand: Hand.solve([...player.holeCards, ...game.communityCards]),
  }))
  const committedTotal = game.players.reduce((total, player) => total + Math.max(0, player.committed ?? 0), 0)
  const deadPot = Math.max(0, game.pot - committedTotal)
  const sidePots = buildSidePots(game.players, deadPot)
  const payouts = new Map<string, number>()
  const overallWinnerHands = Hand.winners(solved.map((entry) => entry.hand))
  const overallWinnerIds = solved
    .filter((entry) => overallWinnerHands.includes(entry.hand))
    .map((entry) => entry.userId)
  const descriptions: string[] = []

  sidePots.forEach((sidePot) => {
    const eligibleSolved = solved.filter((entry) => sidePot.eligiblePlayerIds.includes(entry.userId))
    const winnerHands = Hand.winners(eligibleSolved.map((entry) => entry.hand))
    const winnerIds = eligibleSolved
      .filter((entry) => winnerHands.includes(entry.hand))
      .map((entry) => entry.userId)
    const share = Math.floor(sidePot.amount / Math.max(winnerIds.length, 1))
    let remainder = sidePot.amount - share * winnerIds.length

    winnerIds.forEach((winnerId) => {
      const payout = share + (remainder > 0 ? 1 : 0)
      payouts.set(winnerId, (payouts.get(winnerId) ?? 0) + payout)
      remainder = Math.max(0, remainder - 1)
    })

    if (winnerHands[0]?.descr) descriptions.push(winnerHands[0].descr)
  })
  const players = game.players.map((player) => ({
    ...player,
    stack: player.stack + (payouts.get(player.userId) ?? 0),
  }))
  const summary = descriptions[0] ?? 'Showdown'

  return {
    ...game,
    phase: 'complete' as const,
    completedAt: Date.now(),
    pot: 0,
    payouts: Object.fromEntries(payouts),
    players,
    winnerIds: overallWinnerIds,
    handSummary: summary,
    log: [...game.log, `ショーダウン: ${summary}`, `サイドポット ${sidePots.length}件を精算しました。`],
  }
}

function collectStreetBets(game: GameState) {
  const streetTotal = game.players.reduce((total, player) => total + Math.max(0, player.bet), 0)

  return {
    ...game,
    pot: game.pot + streetTotal,
    players: game.players.map((player) => {
      const { lastAction: _lastAction, ...rest } = player

      void _lastAction

      return {
        ...rest,
        bet: 0,
        committed: player.committed ?? player.bet ?? 0,
        ...(player.status === 'folded' ? { lastAction: 'fold' as const } : {}),
      }
    }),
  }
}

function advanceStreet(game: GameState) {
  const { pendingAdvanceAt: _pendingAdvanceAt, ...readyGame } = game

  void _pendingAdvanceAt

  const collectedGame = collectStreetBets(readyGame)
  let nextGame: GameState = {
    ...collectedGame,
    currentBet: 0,
    lastRaiseAmount: collectedGame.bigBlind,
    actedPlayerIds: [],
    turnStartedAt: Date.now(),
  }

  if (game.phase === 'preflop') {
    nextGame = revealCards({ ...nextGame, phase: 'flop' }, 3)
  } else if (game.phase === 'flop') {
    nextGame = revealCards({ ...nextGame, phase: 'turn' }, 1)
  } else if (game.phase === 'turn') {
    nextGame = revealCards({ ...nextGame, phase: 'river' }, 1)
  } else {
    return showdown({ ...nextGame, phase: 'showdown' })
  }

  const currentTurnIndex =
    firstActionSeatIndex(nextGame) ??
    firstLiveSeatIndex(nextGame.players, nextGame.dealerIndex) ??
    nextGame.currentTurnIndex

  return {
    ...nextGame,
    currentTurnIndex,
    turnStartedAt: Date.now(),
    log: [...nextGame.log, `${phaseLabel(nextGame.phase)}へ進行しました。`],
  }
}

function prepareStreetAdvance(game: GameState) {
  return {
    ...game,
    pendingAdvanceAt: Date.now() + 1000,
  }
}

function isBettingRoundComplete(game: GameState) {
  const contenders = activeContenders(game.players)
  const actedPlayerIds = new Set(game.actedPlayerIds)
  const canStillBetOrRaise = canContinueBetting(game.players)

  if (contenders.length <= 1) return true

  return !game.players.some((player) =>
    needsAction(player, game.currentBet, actedPlayerIds, canStillBetOrRaise),
  )
}

function shouldAutoRunout(game: GameState) {
  if (game.phase === 'complete' || game.pendingAdvanceAt) return false
  if (activeContenders(game.players).length <= 1) return false
  if (canContinueBetting(game.players)) return false

  return isBettingRoundComplete(game)
}

function shouldRevealRunoutHands(game: GameState) {
  const isReadyForRunout =
    Boolean(game.pendingAdvanceAt) ||
    isBettingRoundComplete(game)

  return (
    game.phase !== 'complete' &&
    activeContenders(game.players).length > 1 &&
    !canContinueBetting(game.players) &&
    isReadyForRunout
  )
}

function isCurrentTurnActionable(game: GameState) {
  const actingPlayer = game.players[game.currentTurnIndex]

  if (!actingPlayer) return false

  return needsAction(
    actingPlayer,
    game.currentBet,
    new Set(game.actedPlayerIds),
    canContinueBetting(game.players),
  )
}

function repairTurnCursor(game: GameState) {
  if (game.phase === 'complete' || game.pendingAdvanceAt) {
    return game
  }

  if (isBettingRoundComplete(game)) return prepareStreetAdvance(game)

  if (isCurrentTurnActionable(game)) return game

  const currentTurnIndex = nextActionSeatIndex(game, game.currentTurnIndex)

  if (currentTurnIndex === null || currentTurnIndex === game.currentTurnIndex) return game

  return {
    ...game,
    currentTurnIndex,
    turnStartedAt: Date.now(),
  }
}

function settleUpdatedRoom(room: Room, users: User[], game: GameState) {
  let nextUsers = users
  let nextRoom: Room = { ...room, game }

  if (room.mode === 'cash' && game.phase === 'complete') {
    const settled = settleCashRoomAfterHand(nextRoom, users, game)

    nextUsers = settled.users
    nextRoom = settled.room
  }

  return { users: nextUsers, room: nextRoom }
}

function updateRoomGame(
  state: PersistedState,
  roomId: string,
  updater: (room: Room, game: GameState) => GameState,
) {
  const room = state.rooms.find((candidate) => candidate.id === roomId)

  if (!room?.game) return null

  const updatedGame = repairTurnCursor(updater(room, room.game))

  if (updatedGame === room.game) return null

  const settled = settleUpdatedRoom(room, state.users, updatedGame)
  const rooms = state.rooms.map((candidate) =>
    candidate.id === room.id ? settled.room : candidate,
  )

  return { ...state, users: settled.users, rooms }
}

function phaseLabel(phase: GamePhase) {
  const labels: Record<GamePhase, string> = {
    preflop: 'プリフロップ',
    flop: 'フロップ',
    turn: 'ターン',
    river: 'リバー',
    showdown: 'ショーダウン',
    complete: '完了',
  }

  return labels[phase]
}

function applyGameAction(game: GameState, userId: string, action: GameAction, raiseTo?: number) {
  if (game.phase === 'complete' || game.pendingAdvanceAt) return game

  const actingPlayer = game.players[game.currentTurnIndex]

  if (!actingPlayer || actingPlayer.userId !== userId || actingPlayer.status !== 'active') {
    return game
  }

  const players = game.players.map((player) => ({
    ...player,
    committed: player.committed ?? player.bet ?? 0,
  }))
  const player = players[game.currentTurnIndex]
  let currentBet = game.currentBet
  let lastRaiseAmount = game.lastRaiseAmount ?? game.bigBlind
  let actedPlayerIds = [...new Set([...game.actedPlayerIds, userId])]
  let logEntry = ''

  const pay = (amount: number) => {
    const paid = Math.min(player.stack, Math.max(0, amount))

    player.stack -= paid
    player.bet += paid
    player.committed += paid

    if (player.stack === 0) player.status = 'allIn'

    return paid
  }

  const updateBettingLead = (previousBet: number) => {
    if (player.bet <= previousBet) return

    const raiseAmount = player.bet - previousBet
    currentBet = player.bet

    if (raiseAmount >= lastRaiseAmount) {
      lastRaiseAmount = raiseAmount
      actedPlayerIds = [userId]
    }
  }

  if (action === 'fold') {
    player.status = 'folded'
    player.lastAction = 'fold'
    logEntry = 'フォールド'
  } else if (action === 'check') {
    if (player.bet !== currentBet) return game
    player.lastAction = 'check'
    logEntry = 'チェック'
  } else if (action === 'call') {
    const paid = pay(currentBet - player.bet)
    player.lastAction = 'call'
    logEntry = `${money(paid)} コール`
  } else if (action === 'raise') {
    const previousBet = currentBet
    const minimumRaiseTo = currentBet + lastRaiseAmount
    const maxBet = player.bet + player.stack
    const targetBet = Math.min(maxBet, Math.max(raiseTo ?? minimumRaiseTo, minimumRaiseTo))

    if (targetBet <= currentBet) return game

    pay(targetBet - player.bet)
    updateBettingLead(previousBet)
    player.lastAction = player.status === 'allIn' ? 'allIn' : 'raise'
    logEntry =
      player.status === 'allIn'
        ? `${money(player.bet)} までオールイン`
        : `${money(player.bet)} までレイズ`
  } else if (action === 'allIn') {
    const previousBet = currentBet
    const paid = pay(player.stack)

    updateBettingLead(previousBet)
    player.lastAction = 'allIn'
    logEntry = `${money(paid)} オールイン`
  }

  const nextGame = {
    ...game,
    players,
    currentBet,
    lastRaiseAmount,
    actedPlayerIds,
    log: [...game.log, logEntry],
  }

  if (activeContenders(players).length === 1) {
    return finishWithSingleWinner(nextGame)
  }

  if (isBettingRoundComplete(nextGame)) {
    return prepareStreetAdvance(nextGame)
  }

  const currentTurnIndex = nextActionSeatIndex(nextGame, game.currentTurnIndex)

  if (currentTurnIndex === null) {
    return prepareStreetAdvance(nextGame)
  }

  return {
    ...nextGame,
    currentTurnIndex,
    turnStartedAt: Date.now(),
  }
}

type ArcSliderProps = {
  min: number
  max: number
  step: number
  value: number
  multiplierOptions: { label: string; value: number }[]
  onChange: (value: number) => void
  onEnd?: () => void
  onMultiplier: (multiplier: number) => void
  disabled: boolean
}

function ArcSlider({
  min,
  max,
  step,
  value,
  multiplierOptions,
  onChange,
  onEnd,
  onMultiplier,
  disabled,
}: ArcSliderProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [isDragging, setIsDragging] = useState(false)

  const handlePointer = (e: ReactPointerEvent<SVGElement> | ReactTouchEvent<SVGElement>) => {
    if (disabled || !svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const cx = 100
    const cy = 100

    const touch = 'touches' in e && e.touches.length > 0 ? e.touches[0] : null
    const clientX = 'clientX' in e ? e.clientX : touch?.clientX ?? null
    const clientY = 'clientY' in e ? e.clientY : touch?.clientY ?? null

    if (clientX === null || clientY === null) return

    const viewX = ((clientX - rect.left) / rect.width) * 140 - 20
    const viewY = ((clientY - rect.top) / rect.height) * 140 - 20
    const dx = viewX - cx
    const dy = viewY - cy

    let angle = Math.atan2(dy, dx)
    if (angle > 0) {
      if (dx < 0) angle = -Math.PI
      else angle = -Math.PI / 2
    } else {
      angle = Math.max(-Math.PI, Math.min(-Math.PI / 2, angle))
    }

    const progress = (angle - (-Math.PI)) / (Math.PI / 2)

    let nextValue = min + progress * (max - min)
    if (step) {
      nextValue = Math.round(nextValue / step) * step
    }
    onChange(Math.max(min, Math.min(max, nextValue)))
  }

  const progress = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0
  const angle = -Math.PI + progress * (Math.PI / 2)
  const thumbX = 100 + 80 * Math.cos(angle)
  const thumbY = 100 + 80 * Math.sin(angle)

  return (
    <svg
      ref={svgRef}
      viewBox="-20 -20 140 140"
      className={`arc-slider ${disabled ? 'disabled' : ''}`}
      onPointerMove={(e) => {
        if (isDragging && e.buttons > 0) handlePointer(e)
      }}
      onPointerUp={(e) => {
        setIsDragging(false)
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId)
        }
        onEnd?.()
      }}
      onTouchMove={(e) => {
        if (isDragging) handlePointer(e)
      }}
      onTouchEnd={() => {
        setIsDragging(false)
        onEnd?.()
      }}
      style={{ touchAction: 'none', width: '100%', height: '100%', overflow: 'visible' }}
    >
      <path d="M 20 100 A 80 80 0 0 1 100 20" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="12" strokeLinecap="round" />
      <path d="M 20 100 A 80 80 0 0 1 100 20" fill="none" stroke="#76e2c7" strokeWidth="12" strokeLinecap="round" strokeDasharray="125.66" strokeDashoffset={125.66 * (1 - progress)} />

      {multiplierOptions.map((option, i) => {
         const p = (i + 1) / (multiplierOptions.length + 1)
         const a = -Math.PI + p * (Math.PI / 2)
         const bx = 100 + 104 * Math.cos(a)
         const by = 100 + 104 * Math.sin(a)
         return (
           <g
             key={option.label}
             className="arc-multiplier-btn"
             onPointerDown={(e) => {
               e.stopPropagation()
             }}
             onPointerUp={(e) => {
               e.stopPropagation()
             }}
             onClick={(e) => {
               e.stopPropagation()
               if (!disabled) onMultiplier(option.value)
             }}
             style={{ cursor: 'pointer', pointerEvents: 'auto' }}
           >
             <circle cx={bx} cy={by} r="15" fill="rgba(8, 12, 18, 0.94)" stroke="rgba(255,255,255,0.26)" strokeWidth="1.5" />
             <text x={bx} y={by} dy="3.5" fontSize="9.5" textAnchor="middle" fill="#fff" fontWeight="bold" style={{ pointerEvents: 'none' }}>{option.label}</text>
           </g>
         )
      })}

      <circle cx="20" cy="100" r="18" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.18)" strokeWidth="1.5" />
      <text x="20" y="119" fontSize="8" textAnchor="middle" fill="rgba(255,255,255,0.72)" fontWeight="bold">NO</text>
      <circle
        cx={thumbX}
        cy={thumbY}
        r="12"
        fill="#fff"
        filter="drop-shadow(0 2px 4px rgba(0,0,0,0.5))"
        onPointerDown={(e) => {
          if (disabled) return
          setIsDragging(true)
          e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId)
          handlePointer(e)
        }}
        style={{ cursor: disabled ? 'default' : 'grab', pointerEvents: 'auto' }}
      />
    </svg>
  )
}

function App() {
  const [state, setState] = useState<PersistedState>(() => loadState())
  const [screen, setScreen] = useState<Screen>(() => initialScreenForState(loadState()))
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [syncStatus, setSyncStatus] = useState(
    firebaseEnabled ? 'オンライン同期に接続中' : 'ローカルモード',
  )

  const currentUser = state.users.find((user) => user.id === state.currentUserId) ?? null
  const activeRoom = state.rooms.find((room) => room.id === activeRoomId) ?? null
  const activeRoomPlayerKey = activeRoom?.players.join('|') ?? ''
  const currentDeviceId = getDeviceId()
  const currentAccessRequest = state.accessRequests.find((entry) => entry.deviceId === currentDeviceId)

  useEffect(() => {
    if (!db) return

    const stateRef = doc(db, ...FIRESTORE_STATE_PATH)

    getDoc(stateRef)
      .then((snapshot) => {
        if (!snapshot.exists()) {
          const initial = loadState()
          return setDoc(stateRef, {
            ...stripUndefined(toSharedState(initial)),
            updatedAt: serverTimestamp(),
          })
        }

        return undefined
      })
      .catch(() => {
        setSyncStatus('オンライン同期に接続できません')
      })

    return onSnapshot(
      stateRef,
      (snapshot) => {
        if (!snapshot.exists()) return

        const data = snapshot.data() as SharedState
        setState((current) => {
          const next = normalizeState({
            ...current,
            users: data.users ?? [],
            rooms: data.rooms ?? [],
            accessRequests: data.accessRequests ?? current.accessRequests,
            approvedDeviceIds: data.approvedDeviceIds ?? current.approvedDeviceIds,
          })

          localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
          return next
        })
        setSyncStatus('オンライン同期中')
      },
      () => {
        setSyncStatus('オンライン同期に接続できません')
      },
    )
  }, [])

  useEffect(() => {
    if (screen === 'lobby' && activeRoom?.status === 'playing') {
      queueMicrotask(() => setScreen('game'))
    }
  }, [activeRoom?.status, screen])

  useEffect(() => {
    if (screen === 'accessRequest' && isDeviceApproved(state)) {
      queueMicrotask(() => setScreen(state.currentUserId ? initialScreenForState(state) : 'login'))
    }
  }, [screen, state])

  const persist = (next: PersistedState) => {
    setState(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))

    if (db) {
      setDoc(doc(db, ...FIRESTORE_STATE_PATH), {
        ...stripUndefined(toSharedState({ ...next, rooms: pruneRooms(next.rooms) })),
        updatedAt: serverTimestamp(),
      }).catch(() => {
        setSyncStatus('オンライン同期に保存できません')
      })
    }
  }

  const commitLocalState = (next: PersistedState) => {
    setState(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }

  const commitSyncedMutation = (mutate: (latest: PersistedState) => PersistedState | null) => {
    if (!db) {
      setState((current) => {
        const next = mutate(current)

        if (!next) return current

        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
        return next
      })
      return
    }

    const stateRef = doc(db, ...FIRESTORE_STATE_PATH)

    runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(stateRef)
      const data = snapshot.exists() ? (snapshot.data() as SharedState) : toSharedState(state)
      const latest = normalizeState({
        ...state,
        users: data.users ?? [],
        rooms: data.rooms ?? [],
        accessRequests: data.accessRequests ?? state.accessRequests,
        approvedDeviceIds: data.approvedDeviceIds ?? state.approvedDeviceIds,
      })
      const next = mutate(latest)

      if (!next) return null

      transaction.set(stateRef, {
        ...stripUndefined(toSharedState({ ...next, rooms: pruneRooms(next.rooms) })),
        updatedAt: serverTimestamp(),
      })

      return next
    })
      .then((next) => {
        if (next) commitLocalState(next)
      })
      .catch(() => {
        setSyncStatus('オンライン同期に保存できません')
      })
  }

  useEffect(() => {
    if (screen !== 'accessRequest' && !isDeviceApproved(state)) {
      queueMicrotask(() => {
        persist({ ...state, currentUserId: null })
        setActiveRoomId(null)
        setScreen('accessRequest')
      })
    }
    // Access revocation is driven by synced state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, state.accessRequests, state.approvedDeviceIds])

  const goBack = () => {
    setMessage('')
    const nextByScreen: Partial<Record<Screen, Screen>> = {
      register: 'login',
      create: 'home',
      adminUsers: 'adminHome',
      adminGames: 'adminHome',
      adminAccess: 'adminHome',
      cash: 'create',
      tournament: 'create',
      join: 'home',
      lobby: 'home',
      friends: 'home',
      addFriend: 'friends',
      game: 'lobby',
    }

    setScreen(nextByScreen[screen] ?? 'home')
  }

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') ?? '').trim()
    const passcode = String(form.get('passcode') ?? '')
    const passcodeHash = await hashPasscode(passcode)
    const user = state.users.find(
      (candidate) =>
        candidate.username === username &&
        (candidate.passcodeHash === passcodeHash ||
          (candidate as LegacyUser).passcode === passcode),
    )

    if (!user) {
      setMessage('ユーザーネームまたはパスコードが違います。')
      return
    }

    const users = state.users.map((candidate) =>
      candidate.id === user.id ? { ...candidate, passcodeHash } : candidate,
    )

    persist({ ...state, users, currentUserId: user.id })
    setMessage('')
    setScreen(user.isAdmin ? 'adminHome' : 'home')
  }

  const register = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') ?? '').trim()
    const passcode = String(form.get('passcode') ?? '')
    const avatarFile = form.get('avatar')

    if (!username || !passcode) {
      setMessage('ユーザーネームとパスコードを入力してください。')
      return
    }

    if (state.users.some((user) => user.username === username)) {
      setMessage('そのユーザーネームはすでに使われています。')
      return
    }

    const avatar =
      avatarFile instanceof File && avatarFile.size > 0
        ? await readImage(avatarFile)
        : defaultAvatar
    const user: User = {
      id: makeId('FRD'),
      username,
      passcodeHash: await hashPasscode(passcode),
      avatar,
      rank: rankForChipBalance(INITIAL_CHIPS),
      chips: INITIAL_CHIPS,
      recoveryStars: 0,
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
    }

    persist({ ...state, users: [...state.users, user], currentUserId: user.id })
    setMessage('')
    setScreen('home')
  }

  const logout = () => {
    persist({ ...state, currentUserId: null })
    setActiveRoomId(null)
    setMessage('')
    setScreen(isDeviceApproved(state) ? 'login' : 'accessRequest')
  }

  const requestAccess = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') ?? '').trim()

    if (!name) {
      setMessage('名前を入力してください。')
      return
    }

    const request: AccessRequest = {
      deviceId: currentDeviceId,
      name,
      status: 'pending',
      requestedAt: Date.now(),
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
    }
    const accessRequests = [
      ...state.accessRequests.filter((entry) => entry.deviceId !== currentDeviceId),
      request,
    ]

    persist({
      ...state,
      accessRequests,
      approvedDeviceIds: state.approvedDeviceIds.filter((deviceId) => deviceId !== currentDeviceId),
      currentUserId: null,
    })
    setMessage('アクセス申請を送信しました。管理者の承認をお待ちください。')
  }

  const approveAccess = (deviceId: string) => {
    const accessRequests = state.accessRequests.map((entry) =>
      entry.deviceId === deviceId ? { ...entry, status: 'approved' as const, reviewedAt: Date.now() } : entry,
    )

    persist({
      ...state,
      accessRequests,
      approvedDeviceIds: [...new Set([...state.approvedDeviceIds, deviceId])],
    })
  }

  const blockAccess = (deviceId: string) => {
    const accessRequests = state.accessRequests.map((entry) =>
      entry.deviceId === deviceId ? { ...entry, status: 'blocked' as const, reviewedAt: Date.now() } : entry,
    )

    persist({
      ...state,
      accessRequests,
      approvedDeviceIds: state.approvedDeviceIds.filter((approvedId) => approvedId !== deviceId),
      currentUserId: deviceId === currentDeviceId ? null : state.currentUserId,
    })

    if (deviceId === currentDeviceId) setScreen('accessRequest')
  }

  const deleteUserAccount = (userId: string) => {
    if (userId === adminUser.id) return

    persist({
      ...state,
      users: state.users.filter((user) => user.id !== userId),
      rooms: state.rooms.map((room) => ({
        ...room,
        players: room.players.filter((playerId) => playerId !== userId),
      })),
      currentUserId: state.currentUserId === userId ? null : state.currentUserId,
    })
  }

  const deleteRoom = (roomId: string) => {
    persist({
      ...state,
      rooms: state.rooms.filter((room) => room.id !== roomId),
    })
  }

  const createRoom = (mode: Room['mode'], settings: CashSettings | TournamentSettings) => {
    if (!currentUser) return

    const room: Room = {
      id: makeId('ROOM'),
      hostId: currentUser.id,
      mode,
      status: 'waiting',
      createdAt: Date.now(),
      players: [currentUser.id],
      participantIds: [currentUser.id],
      settings,
    }

    persist({ ...state, rooms: [...state.rooms, room] })
    setActiveRoomId(room.id)
    setScreen('lobby')
  }

  const joinRoom = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!currentUser) return

    const form = new FormData(event.currentTarget)
    const mode = String(form.get('mode') ?? '')

    if (mode === 'test') {
      const testUsers = createTestUsers(currentUser)
      const nextUsers = [
        ...state.users.filter((user) => !user.id.startsWith(`TEST-${currentUser.id}-`)),
        ...testUsers,
      ]
      const testPlayers = [currentUser.id, ...testUsers.map((user) => user.id)]
      const settings: CashSettings = {
        maxPlayers: 5,
        smallBlind: 100,
        bigBlind: 200,
        ante: 0,
        roomName: 'テストゲーム',
        roomPassword: '',
      }
      const room: Room = {
        id: makeId('TEST'),
        hostId: currentUser.id,
        mode: 'test',
        status: 'playing',
        createdAt: Date.now(),
        players: testPlayers,
        participantIds: testPlayers,
        settings,
      }
      const startedRoom = { ...room, game: createGameState(room, nextUsers) }

      persist({
        ...state,
        users: nextUsers,
        rooms: [
          ...state.rooms.filter((candidate) => !(candidate.mode === 'test' && candidate.hostId === currentUser.id)),
          startedRoom,
        ],
      })
      setActiveRoomId(startedRoom.id)
      setMessage('')
      setScreen('game')
      return
    }

    const roomName = String(form.get('roomName') ?? '').trim()
    const roomPassword = String(form.get('roomPassword') ?? '')
    const room = state.rooms.find(
      (candidate) =>
        candidate.mode === mode &&
        candidate.settings.roomName === roomName &&
        candidate.settings.roomPassword === roomPassword &&
        (candidate.status === 'waiting' || candidate.status === 'playing'),
    )

    if (!room) {
      setMessage('参加できる部屋が見つかりません。')
      return
    }

    if (room.players.includes(currentUser.id)) {
      setActiveRoomId(room.id)
      setScreen(room.status === 'playing' ? 'game' : 'lobby')
      return
    }

    if (room.players.length >= room.settings.maxPlayers) {
      setMessage('この部屋は満席です。')
      return
    }

    const rooms = state.rooms.map((candidate) =>
      candidate.id === room.id
        ? {
            ...candidate,
            players: [...candidate.players, currentUser.id],
            participantIds: [...new Set([...(candidate.participantIds ?? candidate.players), currentUser.id])],
          }
        : candidate,
    )

    persist({ ...state, rooms })
    setActiveRoomId(room.id)
    setMessage('')
    setScreen(room.status === 'playing' ? 'game' : 'lobby')
  }

  const startGame = () => {
    if (!activeRoom || !currentUser || activeRoom.hostId !== currentUser.id) return
    if (activeRoom.players.length < 2) {
      setMessage('ゲーム開始には2人以上の参加が必要です。')
      return
    }

    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id
        ? {
            ...room,
            status: 'playing' as const,
            participantIds: [...new Set([...(room.participantIds ?? []), ...room.players])],
            game: createGameState(room, state.users),
          }
        : room,
    )

    persist({ ...state, rooms })
    setScreen('game')
  }

  const handleGameAction = (action: GameAction, raiseTo?: number) => {
    if (!activeRoomId || !currentUser) return

    const actorId = currentUser.id
    const roomId = activeRoomId

    commitSyncedMutation((latest) =>
      updateRoomGame(latest, roomId, (_room, game) =>
        applyGameAction(game, actorId, action, raiseTo),
      )
    )
  }

  const startNextHand = () => {
    if (!activeRoom?.game || !currentUser || activeRoom.hostId !== currentUser.id) return
    if (activeRoom.game.phase !== 'complete') return

    let users = state.users
    let readyRoom = activeRoom

    if (activeRoom.mode === 'cash') {
      const settled = settleCashRoomAfterHand(activeRoom, state.users, activeRoom.game)
      users = settled.users
      readyRoom = settled.room
    }

    if (activeRoom.endAfterHand) {
      finishActiveRoom(users)
      return
    }

    if (nextHandPlayableCount(readyRoom, users) < 2) {
      if (activeRoom.mode === 'tournament') {
        const rooms = state.rooms.map((room) =>
          room.id === activeRoom.id ? { ...room, status: 'finished' as const } : room,
        )

        persist({ ...state, users, rooms })
        setMessage('')
        return
      }

      const rooms = state.rooms.map((room) =>
        room.id === activeRoom.id ? { ...readyRoom, status: 'finished' as const } : room,
      )

      persist({ ...state, users, rooms })
      setMessage('')
      return
    }

    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id
        ? {
            ...readyRoom,
            game: createGameState(readyRoom, users, activeRoom.game),
          }
        : room,
    )

    persist({ ...state, users, rooms })
    setMessage('')
  }

  const finishActiveRoom = (settledUsers = state.users) => {
    if (!activeRoom) return

    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id
        ? { ...room, status: 'finished' as const, endAfterHand: true }
        : room,
    )

    persist({ ...state, users: settledUsers, rooms })
    setMessage('')
  }

  const requestEndGame = () => {
    if (!activeRoom || !currentUser) return

    if (activeRoom.game?.phase === 'complete') {
      finishActiveRoom(
        activeRoom.mode === 'cash' ? settleCashGameUsers(state.users, activeRoom.game) : state.users,
      )
      return
    }

    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id ? { ...room, endAfterHand: true } : room,
    )

    persist({ ...state, rooms })
  }

  const returnHomeFromGame = () => {
    setActiveRoomId(null)
    setMessage('')
    setScreen('home')
  }

  const leaveActiveRoom = () => {
    if (!activeRoom || !currentUser) return

    const isHost = activeRoom.hostId === currentUser.id
    const rooms = isHost
      ? state.rooms.filter((room) => room.id !== activeRoom.id)
      : state.rooms.map((room) =>
          room.id === activeRoom.id
            ? { ...room, players: room.players.filter((id) => id !== currentUser.id) }
            : room,
        )

    persist({ ...state, rooms })
    setActiveRoomId(null)
    setMessage('')
    setScreen('home')
  }

  useEffect(() => {
    if (
      !activeRoom?.game ||
      !currentUser ||
      activeRoom.hostId !== currentUser.id ||
      activeRoom.game.phase !== 'complete' ||
      activeRoom.status === 'finished'
    ) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      if (activeRoom.endAfterHand) {
        finishActiveRoom()
        return
      }

      startNextHand()
    }, 4500)

    return () => window.clearTimeout(timeoutId)
    // The host-only timeout intentionally follows the latest synced room snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeRoom?.endAfterHand,
    activeRoom?.game?.handId,
    activeRoom?.game?.phase,
    activeRoom?.hostId,
    activeRoom?.status,
    activeRoomPlayerKey,
    currentUser?.id,
  ])

  useEffect(() => {
    if (
      !activeRoom?.game ||
      !activeRoom.game.pendingAdvanceAt ||
      !currentUser ||
      activeRoom.hostId !== currentUser.id ||
      activeRoom.status !== 'playing' ||
      activeRoom.game.phase === 'complete'
    ) {
      return
    }

    const delay = Math.max(0, activeRoom.game.pendingAdvanceAt - Date.now())
    const timeoutId = window.setTimeout(() => {
      const roomId = activeRoom.id
      const expectedHandId = activeRoom.game!.handId
      const expectedPendingAdvanceAt = activeRoom.game!.pendingAdvanceAt

      commitSyncedMutation((latest) =>
        updateRoomGame(latest, roomId, (room, latestGame) => {
          if (
            room.status !== 'playing' ||
            latestGame.phase === 'complete' ||
            latestGame.handId !== expectedHandId ||
            latestGame.pendingAdvanceAt !== expectedPendingAdvanceAt
          ) {
            return latestGame
          }

          return advanceStreet(latestGame)
        }),
      )
    }, delay)

    return () => window.clearTimeout(timeoutId)
    // The host advances the next street after the synced one-second action hold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeRoom?.game?.handId,
    activeRoom?.game?.pendingAdvanceAt,
    activeRoom?.game?.phase,
    activeRoom?.hostId,
    activeRoom?.status,
    currentUser?.id,
  ])

  useEffect(() => {
    if (
      !activeRoom?.game ||
      !currentUser ||
      activeRoom.hostId !== currentUser.id ||
      activeRoom.status !== 'playing' ||
      activeRoom.game.pendingAdvanceAt ||
      activeRoom.game.phase === 'complete' ||
      shouldAutoRunout(activeRoom.game)
    ) {
      return
    }

    const game = activeRoom.game
    const repairedGame = repairTurnCursor(game)

    if (repairedGame !== game) {
      const roomId = activeRoom.id
      const repairTimeoutId = window.setTimeout(() => {
        commitSyncedMutation((latest) =>
          updateRoomGame(latest, roomId, (_room, latestGame) => repairTurnCursor(latestGame)),
        )
      }, 0)

      return () => window.clearTimeout(repairTimeoutId)
    }

    const actingPlayer = game.players[game.currentTurnIndex]

    if (!actingPlayer || actingPlayer.status !== 'active') return

    const delay =
      activeRoom.mode === 'test' && actingPlayer.userId !== currentUser.id
        ? 900
        : Math.max(0, game.turnStartedAt + TURN_TIMEOUT_MS + TURN_TIMEOUT_GRACE_MS - Date.now())
    const timeoutId = window.setTimeout(() => {
      const roomId = activeRoom.id
      const expectedHandId = game.handId
      const expectedTurnStartedAt = game.turnStartedAt
      const expectedActorId = actingPlayer.userId

      commitSyncedMutation((latest) =>
        updateRoomGame(latest, roomId, (room, latestGame) => {
          const latestActingPlayer = latestGame.players[latestGame.currentTurnIndex]

          if (
            room.status !== 'playing' ||
            latestGame.phase === 'complete' ||
            latestGame.pendingAdvanceAt ||
            latestGame.handId !== expectedHandId ||
            latestGame.turnStartedAt !== expectedTurnStartedAt ||
            latestActingPlayer?.userId !== expectedActorId ||
            latestActingPlayer.status !== 'active'
          ) {
            return latestGame
          }

          const roundAlreadyComplete = isBettingRoundComplete(latestGame) || shouldAutoRunout(latestGame)

          return roundAlreadyComplete
            ? prepareStreetAdvance(latestGame)
            : applyGameAction(
                latestGame,
                latestActingPlayer.userId,
                latestGame.currentBet - latestActingPlayer.bet <= 0 ? 'check' : 'fold',
              )
        }),
      )
    }, delay)

    return () => window.clearTimeout(timeoutId)
    // The host timeout transaction always re-reads the latest shared room before acting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeRoom?.game?.currentTurnIndex,
    activeRoom?.game,
    activeRoom?.game?.handId,
    activeRoom?.game?.pendingAdvanceAt,
    activeRoom?.game?.phase,
    activeRoom?.game?.turnStartedAt,
    activeRoom?.hostId,
    activeRoom?.id,
    activeRoom?.mode,
    activeRoom?.status,
    currentUser,
    currentUser?.id,
  ])

  useEffect(() => {
    if (
      !activeRoom?.game ||
      !currentUser ||
      activeRoom.hostId !== currentUser.id ||
      activeRoom.status !== 'playing' ||
      activeRoom.game.pendingAdvanceAt ||
      activeRoom.game.phase === 'complete' ||
      !shouldAutoRunout(activeRoom.game)
    ) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      const roomId = activeRoom.id
      const expectedHandId = activeRoom.game!.handId
      const expectedPhase = activeRoom.game!.phase
      const expectedCommunityCount = activeRoom.game!.communityCards.length

      commitSyncedMutation((latest) =>
        updateRoomGame(latest, roomId, (room, latestGame) => {
          if (
            room.status !== 'playing' ||
            latestGame.phase !== expectedPhase ||
            latestGame.phase === 'complete' ||
            latestGame.pendingAdvanceAt ||
            latestGame.handId !== expectedHandId ||
            latestGame.communityCards.length !== expectedCommunityCount ||
            !shouldAutoRunout(latestGame)
          ) {
            return latestGame
          }

          return advanceStreet(latestGame)
        }),
      )
    }, 3000)

    return () => window.clearTimeout(timeoutId)
    // The host progresses all-in runouts from the latest synced game snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeRoom?.game?.communityCards.length,
    activeRoom?.game?.handId,
    activeRoom?.game?.phase,
    activeRoom?.hostId,
    activeRoom?.status,
    currentUser?.id,
  ])

  const sendFriendRequest = (targetId: string) => {
    if (!currentUser || currentUser.id === targetId) return

    const target = state.users.find((user) => user.id === targetId)

    if (!target) {
      setMessage('該当するフレンドIDが見つかりません。')
      return
    }

    if (currentUser.friends.includes(targetId)) {
      setMessage('すでにフレンドです。')
      return
    }

    const users = state.users.map((user) => {
      if (user.id === currentUser.id) {
        return user.outgoingRequests.includes(targetId)
          ? user
          : { ...user, outgoingRequests: [...user.outgoingRequests, targetId] }
      }

      if (user.id === targetId) {
        return user.incomingRequests.includes(currentUser.id)
          ? user
          : { ...user, incomingRequests: [...user.incomingRequests, currentUser.id] }
      }

      return user
    })

    persist({ ...state, users })
    setMessage(`${target.username} に申請を送りました。`)
  }

  const acceptFriendRequest = (requesterId: string) => {
    if (!currentUser) return

    const users = state.users.map((user) => {
      if (user.id === currentUser.id) {
        return {
          ...user,
          friends: user.friends.includes(requesterId)
            ? user.friends
            : [...user.friends, requesterId],
          incomingRequests: user.incomingRequests.filter((id) => id !== requesterId),
        }
      }

      if (user.id === requesterId) {
        return {
          ...user,
          friends: user.friends.includes(currentUser.id)
            ? user.friends
            : [...user.friends, currentUser.id],
          outgoingRequests: user.outgoingRequests.filter((id) => id !== currentUser.id),
        }
      }

      return user
    })

    persist({ ...state, users })
    setMessage('フレンドに追加しました。')
  }

  return (
    <main className={`app-shell ${screen === 'game' ? 'game-app' : ''}`}>
      {screen !== 'accessRequest' && screen !== 'login' && screen !== 'register' && screen !== 'game' && (
        <TopBar user={currentUser} syncStatus={syncStatus} onBack={goBack} onLogout={logout} />
      )}

      {screen === 'accessRequest' && (
        <AccessRequestScreen
          request={currentAccessRequest}
          message={message}
          onSubmit={requestAccess}
        />
      )}

      {screen === 'login' && (
        <AuthPanel
          title="Poker Night"
          subtitle="友達だけのオンラインテーブルへ"
          message={message}
          onSubmit={login}
          actionLabel="ログイン"
          footerLabel="新規登録"
          onFooterClick={() => {
            setMessage('')
            setScreen('register')
          }}
        />
      )}

      {screen === 'register' && (
        <RegisterPanel
          message={message}
          onSubmit={register}
          onBack={() => {
            setMessage('')
            setScreen('login')
          }}
        />
      )}

      {screen === 'home' && currentUser && (
        <HomeScreen
          user={currentUser}
          users={state.users}
          onCreate={() => setScreen('create')}
          onJoin={() => setScreen('join')}
          onFriends={() => setScreen('friends')}
        />
      )}

      {screen === 'adminHome' && currentUser?.isAdmin && (
        <AdminHomeScreen
          onUsers={() => setScreen('adminUsers')}
          onGames={() => setScreen('adminGames')}
          onAccess={() => setScreen('adminAccess')}
        />
      )}

      {screen === 'adminUsers' && currentUser?.isAdmin && (
        <AdminUsersScreen users={state.users} onDelete={deleteUserAccount} />
      )}

      {screen === 'adminGames' && currentUser?.isAdmin && (
        <AdminGamesScreen rooms={state.rooms} users={state.users} onDelete={deleteRoom} />
      )}

      {screen === 'adminAccess' && currentUser?.isAdmin && (
        <AdminAccessScreen
          requests={state.accessRequests}
          approvedDeviceIds={state.approvedDeviceIds}
          onApprove={approveAccess}
          onBlock={blockAccess}
        />
      )}

      {screen === 'create' && (
        <ChoiceScreen
          title="ゲーム作成"
          description="プレイ形式を選んで、友達を待機ルームへ招待できます。"
          choices={[
            { title: 'キャッシュゲーム', detail: '実チップ残高と連動するリングゲーム', onClick: () => setScreen('cash') },
            { title: 'トーナメント', detail: '固定スタックとレベル進行で競うゲーム', onClick: () => setScreen('tournament') },
          ]}
        />
      )}

      {screen === 'cash' && <CashCreateScreen onCreate={(settings) => createRoom('cash', settings)} />}

      {screen === 'tournament' && (
        <TournamentCreateScreen onCreate={(settings) => createRoom('tournament', settings)} />
      )}

      {screen === 'join' && <JoinScreen message={message} onSubmit={joinRoom} />}

      {screen === 'lobby' && activeRoom && currentUser && (
        <LobbyScreen
          room={activeRoom}
          users={state.users}
          isHost={activeRoom.hostId === currentUser.id}
          message={message}
          onStart={startGame}
          onLeave={leaveActiveRoom}
        />
      )}

      {screen === 'friends' && currentUser && (
        <FriendsScreen
          user={currentUser}
          users={state.users}
          onAdd={() => {
            setMessage('')
            setScreen('addFriend')
          }}
        />
      )}

      {screen === 'addFriend' && currentUser && (
        <AddFriendScreen
          user={currentUser}
          users={state.users}
          message={message}
          onRequest={sendFriendRequest}
          onAccept={acceptFriendRequest}
        />
      )}

      {screen === 'game' && activeRoom && currentUser && (
        <GameScreen
          room={activeRoom}
          users={state.users}
          currentUser={currentUser}
          isHost={activeRoom.hostId === currentUser.id}
          onAction={handleGameAction}
          onLeave={leaveActiveRoom}
          onRequestEnd={requestEndGame}
          onHome={returnHomeFromGame}
        />
      )}
    </main>
  )
}

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const image = new Image()

      image.onload = () => {
        const size = 160
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')

        if (!context) {
          resolve(String(reader.result))
          return
        }

        canvas.width = size
        canvas.height = size

        const sourceSize = Math.min(image.width, image.height)
        const sourceX = (image.width - sourceSize) / 2
        const sourceY = (image.height - sourceSize) / 2

        context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, size, size)
        resolve(canvas.toDataURL('image/jpeg', 0.74))
      }

      image.onerror = () => resolve(String(reader.result))
      image.src = String(reader.result)
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function AuthPanel({
  title,
  subtitle,
  message,
  onSubmit,
  actionLabel,
  footerLabel,
  onFooterClick,
}: {
  title: string
  subtitle: string
  message: string
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  actionLabel: string
  footerLabel: string
  onFooterClick: () => void
}) {
  return (
    <section className="auth-layout">
      <div className="table-visual" aria-hidden="true">
        <div className="felt">
          <span className="card card-one">A</span>
          <span className="card card-two">K</span>
          <span className="chip-stack chip-a"></span>
          <span className="chip-stack chip-b"></span>
        </div>
      </div>
      <form className="panel auth-panel" onSubmit={onSubmit}>
        <p className="eyebrow">private poker room</p>
        <h1>{title}</h1>
        <p className="lead">{subtitle}</p>
        <label>
          ユーザーネーム
          <input name="username" autoComplete="username" required />
        </label>
        <label>
          パスコード
          <input name="passcode" type="password" autoComplete="current-password" required />
        </label>
        {message && <p className="message">{message}</p>}
        <button type="submit" className="primary-button">
          {actionLabel}
        </button>
        <button type="button" className="ghost-button" onClick={onFooterClick}>
          {footerLabel}
        </button>
      </form>
    </section>
  )
}

function RegisterPanel({
  message,
  onSubmit,
  onBack,
}: {
  message: string
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onBack: () => void
}) {
  return (
    <section className="auth-layout">
      <div className="table-visual compact" aria-hidden="true">
        <div className="felt">
          <span className="avatar-frame silver preview-avatar"></span>
          <span className="chip-stack chip-a"></span>
        </div>
      </div>
      <form className="panel auth-panel" onSubmit={onSubmit}>
        <p className="eyebrow">new player</p>
        <h1>新規登録</h1>
        <p className="lead">初期ランクはホワイトビギナー、所持チップは {money(INITIAL_CHIPS)} です。</p>
        <label>
          ユーザーネーム
          <input name="username" autoComplete="username" required />
        </label>
        <label>
          パスコード
          <input name="passcode" type="password" autoComplete="new-password" required />
        </label>
        <label>
          ユーザーアイコン
          <input name="avatar" type="file" accept="image/*" />
        </label>
        {message && <p className="message">{message}</p>}
        <button type="submit" className="primary-button">
          登録してログイン
        </button>
        <button type="button" className="ghost-button" onClick={onBack}>
          戻る
        </button>
      </form>
    </section>
  )
}

function TopBar({
  user,
  syncStatus,
  onBack,
  onLogout,
}: {
  user: User | null
  syncStatus: string
  onBack: () => void
  onLogout: () => void
}) {
  return (
    <header className="top-bar">
      <button type="button" className="icon-button" onClick={onBack} aria-label="戻る">
        ←
      </button>
      {user && (
        <div className="user-chip">
          <Avatar user={user} size="small" />
          <div>
            <strong>{user.username}</strong>
            <span>
              {money(user.chips)} · {syncStatus}
            </span>
          </div>
        </div>
      )}
      <button type="button" className="text-button" onClick={onLogout}>
        ログアウト
      </button>
    </header>
  )
}

function AccessRequestScreen({
  request,
  message,
  onSubmit,
}: {
  request?: AccessRequest
  message: string
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const statusText =
    request?.status === 'approved'
      ? '承認済みです。ログイン画面へ移動します。'
      : request?.status === 'pending'
        ? '申請中です。管理者の承認をお待ちください。'
        : request?.status === 'blocked'
          ? 'この端末はアクセス不可です。再申請できます。'
          : 'この端末はまだ承認されていません。'

  return (
    <section className="auth-layout">
      <div className="table-visual compact" aria-hidden="true">
        <div className="felt">
          <span className="chip-stack chip-a"></span>
          <span className="chip-stack chip-b"></span>
        </div>
      </div>
      <form className="panel auth-panel" onSubmit={onSubmit}>
        <p className="eyebrow">access request</p>
        <h1>管理者へアクセス申請</h1>
        <p className="lead">{statusText}</p>
        <label>
          申請者名
          <input name="name" defaultValue={request?.name ?? ''} autoComplete="name" required />
        </label>
        <p className="device-note">端末ID: {getDeviceId()}</p>
        {message && <p className="message">{message}</p>}
        <button type="submit" className="primary-button">
          申請
        </button>
      </form>
    </section>
  )
}

function AdminHomeScreen({
  onUsers,
  onGames,
  onAccess,
}: {
  onUsers: () => void
  onGames: () => void
  onAccess: () => void
}) {
  return (
    <section className="screen home-screen">
      <div className="section-heading">
        <p className="eyebrow">admin</p>
        <h1>管理者ホーム</h1>
        <p className="lead">ユーザ、ゲーム、アクセス申請を管理できます。</p>
      </div>
      <div className="action-grid admin-grid">
        <button type="button" className="nav-card" onClick={onUsers}>
          <span>U</span>
          <strong>ユーザ管理</strong>
          <small>登録済みユーザを確認・削除</small>
        </button>
        <button type="button" className="nav-card" onClick={onGames}>
          <span>G</span>
          <strong>ゲーム管理</strong>
          <small>作成済みゲームを確認・削除</small>
        </button>
        <button type="button" className="nav-card" onClick={onAccess}>
          <span>A</span>
          <strong>アクセス管理</strong>
          <small>端末申請を承認・停止</small>
        </button>
      </div>
    </section>
  )
}

function AdminUsersScreen({ users, onDelete }: { users: User[]; onDelete: (userId: string) => void }) {
  return (
    <section className="screen narrow-screen">
      <div className="section-heading">
        <p className="eyebrow">users</p>
        <h1>ユーザ管理</h1>
      </div>
      <div className="list-table admin-table">
        {users.map((user) => (
          <div className="table-row admin-row" key={user.id}>
            <Avatar user={user} size="small" />
            <strong>{user.username}</strong>
            <span>{user.isAdmin ? '管理者' : `${rankLabels[user.rank]} ${money(user.chips)}`}</span>
            <button type="button" className="danger-button" disabled={user.isAdmin} onClick={() => onDelete(user.id)}>
              削除
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

function AdminGamesScreen({
  rooms,
  users,
  onDelete,
}: {
  rooms: Room[]
  users: User[]
  onDelete: (roomId: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState<'all' | Room['status']>('all')
  const filteredRooms = rooms.filter((room) => statusFilter === 'all' || room.status === statusFilter)

  return (
    <section className="screen narrow-screen">
      <div className="section-heading">
        <p className="eyebrow">games</p>
        <h1>ゲーム管理</h1>
        <p className="lead">終了済みゲームの履歴は直近20件まで自動保持します。</p>
      </div>
      <div className="admin-filter-row">
        <button type="button" className={statusFilter === 'all' ? 'primary-button' : 'ghost-button'} onClick={() => setStatusFilter('all')}>すべて</button>
        <button type="button" className={statusFilter === 'waiting' ? 'primary-button' : 'ghost-button'} onClick={() => setStatusFilter('waiting')}>待機中</button>
        <button type="button" className={statusFilter === 'playing' ? 'primary-button' : 'ghost-button'} onClick={() => setStatusFilter('playing')}>プレイ中</button>
        <button type="button" className={statusFilter === 'finished' ? 'primary-button' : 'ghost-button'} onClick={() => setStatusFilter('finished')}>終了済み</button>
      </div>
      <div className="list-table admin-table">
        {filteredRooms.length === 0 && <p className="empty-text">表示できるゲームはありません。</p>}
        {filteredRooms.map((room) => {
          const host = users.find((user) => user.id === room.hostId)
          const participantNames = (room.participantIds ?? room.players)
            .map((userId) => users.find((user) => user.id === userId)?.username ?? userId)
            .join('、')

          return (
            <div className="table-row admin-row admin-game-row" key={room.id}>
              <strong>{room.settings.roomName}</strong>
              <span>{room.mode === 'cash' ? 'キャッシュ' : 'トーナメント'} · {room.status}</span>
              <span>作成 {room.createdAt ? formatDateTime(room.createdAt) : '不明'}</span>
              <span>人数 {room.players.length}/{room.settings.maxPlayers}</span>
              <span>ホスト {host?.username ?? '不明'}</span>
              <span className="device-detail">参加者 {participantNames || 'なし'}</span>
              <button type="button" className="danger-button" onClick={() => onDelete(room.id)}>
                削除
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function AdminAccessScreen({
  requests,
  approvedDeviceIds,
  onApprove,
  onBlock,
}: {
  requests: AccessRequest[]
  approvedDeviceIds: string[]
  onApprove: (deviceId: string) => void
  onBlock: (deviceId: string) => void
}) {
  const sortedRequests = [...requests].sort((a, b) => b.requestedAt - a.requestedAt)

  return (
    <section className="screen narrow-screen">
      <div className="section-heading">
        <p className="eyebrow">access</p>
        <h1>アクセス管理</h1>
        <p className="lead">承認済み端末 {approvedDeviceIds.length} 件</p>
      </div>
      <div className="list-table admin-table access-table">
        {sortedRequests.length === 0 && <p className="empty-text">アクセス申請はまだありません。</p>}
        {sortedRequests.map((request) => (
          <div className="table-row admin-row access-row" key={request.deviceId}>
            <strong>{request.name}</strong>
            <span>{request.status} · {formatDateTime(request.requestedAt)}</span>
            <span>{request.platform || 'unknown'} · {request.language}</span>
            <span className="device-detail">{request.deviceId}</span>
            <span className="device-detail">{request.userAgent}</span>
            <button type="button" className="primary-button" disabled={request.status === 'approved'} onClick={() => onApprove(request.deviceId)}>
              承認
            </button>
            <button type="button" className="danger-button" onClick={() => onBlock(request.deviceId)}>
              削除
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

function HomeScreen({
  user,
  users,
  onCreate,
  onJoin,
  onFriends,
}: {
  user: User
  users: User[]
  onCreate: () => void
  onJoin: () => void
  onFriends: () => void
}) {
  const [showRanks, setShowRanks] = useState(false)
  const visibleUsers = users.filter((candidate) => candidate.id === user.id || user.friends.includes(candidate.id))

  return (
    <section className="screen home-screen">
      <div className="hero-band">
        <Avatar user={user} size="large" />
        <div className="home-profile-copy">
          <p className="eyebrow">home</p>
          <h1>{user.username}</h1>
          <p className="lead">
            {rankLabels[user.rank]}ランク · 所持チップ {money(user.chips)}
          </p>
          <p className="version-label">{APP_VERSION}</p>
        </div>
        <button type="button" className="primary-button rank-table-button" onClick={() => setShowRanks(true)}>
          ランク表
        </button>
      </div>
      {showRanks && <RankTableModal users={visibleUsers} onClose={() => setShowRanks(false)} />}
      <div className="action-grid">
        <button type="button" className="nav-card" onClick={onCreate}>
          <span>♠</span>
          <strong>ゲーム作成</strong>
          <small>ルールを決めて待機ルームを作成</small>
        </button>
        <button type="button" className="nav-card" onClick={onJoin}>
          <span>♦</span>
          <strong>ゲーム参加</strong>
          <small>部屋名とパスワードで参加</small>
        </button>
        <button type="button" className="nav-card" onClick={onFriends}>
          <span>♣</span>
          <strong>フレンド</strong>
          <small>フレンド一覧と申請を管理</small>
        </button>
      </div>
    </section>
  )
}

function RankTableModal({
  users,
  onClose,
}: {
  users: User[]
  onClose: () => void
}) {
  return (
    <div className="rank-modal-overlay">
      <div className="rank-modal-panel">
        <div className="rank-modal-heading">
          <h1>ランク表</h1>
          <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる">
            ×
          </button>
        </div>
        <div className="rank-list">
          {[...ranks].reverse().map((rank) => (
            <div className="rank-row" key={rank}>
              <span className={`rank-swatch rank-${rank}`}></span>
              <strong>{rankLabels[rank]}</strong>
              <div className="rank-users">
                {users
                  .filter((candidate) => candidate.rank === rank)
                  .map((candidate) => (
                    <span className="rank-user-chip" key={candidate.id}>
                      <Avatar user={candidate} size="small" />
                      {candidate.username}
                    </span>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function ChoiceScreen({
  title,
  description,
  choices,
}: {
  title: string
  description: string
  choices: { title: string; detail: string; onClick: () => void }[]
}) {
  return (
    <section className="screen">
      <div className="section-heading">
        <p className="eyebrow">create</p>
        <h1>{title}</h1>
        <p className="lead">{description}</p>
      </div>
      <div className="choice-grid">
        {choices.map((choice) => (
          <button type="button" className="choice-card" key={choice.title} onClick={choice.onClick}>
            <strong>{choice.title}</strong>
            <span>{choice.detail}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function CashCreateScreen({ onCreate }: { onCreate: (settings: CashSettings) => void }) {
  const [settings, setSettings] = useState(emptyCashSettings)
  const isValidNumber = (value: NumericInputValue, min: number) => value !== '' && value >= min
  const canCreate =
    isValidNumber(settings.maxPlayers, 2) &&
    isValidNumber(settings.smallBlind, 1) &&
    isValidNumber(settings.bigBlind, 1) &&
    isValidNumber(settings.ante, 0) &&
    settings.roomName.trim() !== '' &&
    settings.roomPassword !== ''

  return (
    <CreateForm
      title="キャッシュゲーム作成"
      onSubmit={() =>
        canCreate &&
        onCreate({
          maxPlayers: Number(settings.maxPlayers),
          smallBlind: Number(settings.smallBlind),
          bigBlind: Number(settings.bigBlind),
          ante: Number(settings.ante),
          roomName: settings.roomName,
          roomPassword: settings.roomPassword,
        })
      }
      disabled={!canCreate}
    >
      <NumberInput label="最大参加人数" value={settings.maxPlayers} onChange={(maxPlayers) => setSettings({ ...settings, maxPlayers })} min={2} />
      <NumberInput label="SB ($)" value={settings.smallBlind} onChange={(smallBlind) => setSettings({ ...settings, smallBlind })} min={1} />
      <NumberInput label="BB ($)" value={settings.bigBlind} onChange={(bigBlind) => setSettings({ ...settings, bigBlind })} min={1} />
      <AnteInput value={settings.ante} onChange={(ante) => setSettings({ ...settings, ante })} />
      <TextInput label="部屋名" value={settings.roomName} onChange={(roomName) => setSettings({ ...settings, roomName })} />
      <TextInput label="部屋パスワード" value={settings.roomPassword} onChange={(roomPassword) => setSettings({ ...settings, roomPassword })} />
    </CreateForm>
  )
}

function TournamentCreateScreen({
  onCreate,
}: {
  onCreate: (settings: TournamentSettings) => void
}) {
  const [settings, setSettings] = useState<TournamentSettingsDraft>(emptyTournamentSettings)
  const isValidNumber = (value: NumericInputValue, min: number) => value !== '' && value >= min
  const canCreate =
    isValidNumber(settings.maxPlayers, 2) &&
    isValidNumber(settings.startingChips, 1000) &&
    isValidNumber(settings.initialSmallBlind, 1) &&
    isValidNumber(settings.initialBigBlind, 1) &&
    isValidNumber(settings.levelMultiplier, 1) &&
    isValidNumber(settings.maxLevel, 1) &&
    isValidNumber(settings.levelMinutes, 1) &&
    settings.roomName.trim() !== '' &&
    settings.roomPassword !== ''

  return (
    <CreateForm
      title="トーナメント作成"
      onSubmit={() =>
        canCreate &&
        onCreate({
          maxPlayers: Number(settings.maxPlayers),
          startingChips: Number(settings.startingChips),
          initialSmallBlind: Number(settings.initialSmallBlind),
          initialBigBlind: Number(settings.initialBigBlind),
          levelMultiplier: Number(settings.levelMultiplier),
          maxLevel: Number(settings.maxLevel),
          levelMinutes: Number(settings.levelMinutes),
          roomName: settings.roomName,
          roomPassword: settings.roomPassword,
        })
      }
      disabled={!canCreate}
    >
      <NumberInput label="最大参加人数" value={settings.maxPlayers} onChange={(maxPlayers) => setSettings({ ...settings, maxPlayers })} min={2} />
      <NumberInput label="所持チップ額 ($)" value={settings.startingChips} onChange={(startingChips) => setSettings({ ...settings, startingChips })} min={1000} />
      <NumberInput label="初期SB ($)" value={settings.initialSmallBlind} onChange={(initialSmallBlind) => setSettings({ ...settings, initialSmallBlind })} min={1} />
      <NumberInput label="初期BB / Ante ($)" value={settings.initialBigBlind} onChange={(initialBigBlind) => setSettings({ ...settings, initialBigBlind })} min={1} />
      <NumberInput label="レベル倍率" value={settings.levelMultiplier} onChange={(levelMultiplier) => setSettings({ ...settings, levelMultiplier })} min={1} step={0.5} />
      <NumberInput label="最大レベル" value={settings.maxLevel} onChange={(maxLevel) => setSettings({ ...settings, maxLevel })} min={1} />
      <NumberInput label="レベアップ間隔 (分)" value={settings.levelMinutes} onChange={(levelMinutes) => setSettings({ ...settings, levelMinutes })} min={1} />
      <TextInput label="部屋名" value={settings.roomName} onChange={(roomName) => setSettings({ ...settings, roomName })} />
      <TextInput label="部屋パスワード" value={settings.roomPassword} onChange={(roomPassword) => setSettings({ ...settings, roomPassword })} />
    </CreateForm>
  )
}

function CreateForm({
  title,
  children,
  onSubmit,
  disabled,
}: {
  title: string
  children: ReactNode
  onSubmit: () => void
  disabled?: boolean
}) {
  return (
    <section className="screen">
      <form
        className="panel form-panel"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div className="section-heading compact-heading">
          <p className="eyebrow">room settings</p>
          <h1>{title}</h1>
        </div>
        <div className="form-grid">{children}</div>
        <button type="submit" className="primary-button" disabled={disabled}>
          作成
        </button>
      </form>
    </section>
  )
}

function NumberInput({
  label,
  value,
  onChange,
  min,
  step = 1,
}: {
  label: string
  value: NumericInputValue
  onChange: (value: NumericInputValue) => void
  min: number
  step?: number
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        value={value}
        min={min}
        step={step}
        onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
        required
        style={{ fontSize: '16px' }}
      />
    </label>
  )
}

function AnteInput({
  value,
  onChange,
}: {
  value: NumericInputValue
  onChange: (value: NumericInputValue) => void
}) {
  return (
    <label>
      Ante ($)
      <input
        type="number"
        value={value}
        min={0}
        placeholder="例: 100"
        onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
        required
        style={{ fontSize: '16px' }}
      />
    </label>
  )
}

function TextInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label>
      {label}
      <input value={value} onChange={(event) => onChange(event.target.value)} required />
    </label>
  )
}

function JoinScreen({
  message,
  onSubmit,
}: {
  message: string
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <section className="screen narrow-screen">
      <form className="panel form-panel" onSubmit={onSubmit}>
        <div className="section-heading compact-heading">
          <p className="eyebrow">join</p>
          <h1>ゲーム参加</h1>
        </div>
        <label>
          ゲーム形式
          <select name="mode" defaultValue="cash" required>
            <option value="cash">キャッシュゲーム</option>
            <option value="tournament">トーナメント</option>
          </select>
        </label>
        <label>
          部屋名
          <input name="roomName" required />
        </label>
        <label>
          部屋パスワード
          <input name="roomPassword" required />
        </label>
        {message && <p className="message">{message}</p>}
        <button type="submit" className="primary-button">
          参加
        </button>
      </form>
    </section>
  )
}

function LobbyScreen({
  room,
  users,
  isHost,
  message,
  onStart,
  onLeave,
}: {
  room: Room
  users: User[]
  isHost: boolean
  message: string
  onStart: () => void
  onLeave: () => void
}) {
  const players = room.players
    .map((id) => users.find((user) => user.id === id))
    .filter((user): user is User => Boolean(user))

  return (
    <section className="screen">
      <div className="section-heading">
        <p className="eyebrow">{room.mode}</p>
        <h1>{room.settings.roomName}</h1>
        <p className="lead">
          {players.length}/{room.settings.maxPlayers} 人が参加中
        </p>
      </div>
      <div className="player-list">
        {players.map((player) => (
          <div className="player-row" key={player.id}>
            <Avatar user={player} size="medium" />
            <div>
              <strong>{player.username}</strong>
              <span>{money(player.chips)}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="button-row">
        <button type="button" className="primary-button wide-button" onClick={onStart} disabled={!isHost}>
          ゲーム開始
        </button>
        <button type="button" className="ghost-button wide-button" onClick={onLeave}>
          {isHost ? '部屋を閉じる' : '退室'}
        </button>
      </div>
      {message && <p className="message">{message}</p>}
      {!isHost && <p className="hint">ホストが開始するとゲーム画面に進みます。</p>}
    </section>
  )
}

function FriendsScreen({
  user,
  users,
  onAdd,
}: {
  user: User
  users: User[]
  onAdd: () => void
}) {
  const friends = user.friends
    .map((id) => users.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is User => Boolean(candidate))

  const copyFriendId = async () => {
    await navigator.clipboard.writeText(user.id)
  }

  return (
    <section className="screen">
      <div className="friend-toolbar">
        <div>
          <p className="eyebrow">friend id</p>
          <button type="button" className="copy-id" onClick={copyFriendId}>
            {user.id}
          </button>
        </div>
        <button type="button" className="primary-button" onClick={onAdd}>
          フレンド追加
        </button>
      </div>
      <div className="list-table">
        <div className="table-header">
          <span>アイコン</span>
          <span>フレンド名</span>
          <span>所持チップ数</span>
        </div>
        {friends.length === 0 && <p className="empty-state">まだフレンドがいません。</p>}
        {friends.map((friend) => (
          <div className="table-row" key={friend.id}>
            <Avatar user={friend} size="small" />
            <strong>{friend.username}</strong>
            <span>{money(friend.chips)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function AddFriendScreen({
  user,
  users,
  message,
  onRequest,
  onAccept,
}: {
  user: User
  users: User[]
  message: string
  onRequest: (targetId: string) => void
  onAccept: (requesterId: string) => void
}) {
  const [friendId, setFriendId] = useState('')
  const foundUser = useMemo(
    () => users.find((candidate) => candidate.id === friendId.trim()),
    [friendId, users],
  )
  const incoming = user.incomingRequests
    .map((id) => users.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is User => Boolean(candidate))
  const outgoing = user.outgoingRequests
    .map((id) => users.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is User => Boolean(candidate))

  return (
    <section className="screen">
      <div className="split-layout">
        <div className="panel form-panel">
          <p className="eyebrow">requests</p>
          <h1>申請中</h1>
          {incoming.length === 0 && outgoing.length === 0 && (
            <p className="empty-state">申請はありません。</p>
          )}
          {incoming.map((requester) => (
            <div className="request-row" key={requester.id}>
              <Avatar user={requester} size="small" />
              <strong>{requester.username}</strong>
              <button type="button" className="mini-button" onClick={() => onAccept(requester.id)}>
                承認
              </button>
            </div>
          ))}
          {outgoing.map((target) => (
            <div className="request-row muted-row" key={target.id}>
              <Avatar user={target} size="small" />
              <strong>{target.username}</strong>
              <span>申請中</span>
            </div>
          ))}
        </div>
        <div className="panel form-panel">
          <p className="eyebrow">add friend</p>
          <h1>フレンド追加</h1>
          <label>
            フレンドID
            <input value={friendId} onChange={(event) => setFriendId(event.target.value)} />
          </label>
          {foundUser && (
            <div className="found-user">
              <Avatar user={foundUser} size="small" />
              <strong>{foundUser.username}</strong>
            </div>
          )}
          {message && <p className="message">{message}</p>}
          <button
            type="button"
            className="primary-button"
            onClick={() => onRequest(friendId.trim())}
            disabled={!friendId.trim()}
          >
            申請
          </button>
        </div>
      </div>
    </section>
  )
}

function GameScreen({
  room,
  users,
  currentUser,
  isHost,
  onAction,
  onLeave,
  onRequestEnd,
  onHome,
}: {
  room: Room
  users: User[]
  currentUser: User
  isHost: boolean
  onAction: (action: GameAction, raiseTo?: number) => void
  onLeave: () => void
  onRequestEnd: () => void
  onHome: () => void
}) {
  const [raiseAmount, setRaiseAmount] = useState(0)
  const [showInfo, setShowInfo] = useState(false)
  const [showMatchRanks, setShowMatchRanks] = useState(false)
  const [showFoldConfirm, setShowFoldConfirm] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  void isHost

  // スマホキーボード表示時のスクロール防止
  useEffect(() => {
    const preventScroll = () => { window.scrollTo(0, 0) }
    window.addEventListener('scroll', preventScroll, { passive: false })
    return () => window.removeEventListener('scroll', preventScroll)
  }, [])
  const players = room.players
    .map((id) => users.find((user) => user.id === id))
    .filter((user): user is User => Boolean(user))
  const game = room.game
  const actingPlayer = game?.players[game.currentTurnIndex] ?? null
  const currentGamePlayer = game?.players.find((player) => player.userId === currentUser.id)
  const currentPlayerIndex = game?.players.findIndex((player) => player.userId === currentUser.id) ?? -1
  const isAllInLocked = game ? shouldAutoRunout(game) : false
  const isMyTurn =
    Boolean(game) &&
    game?.phase !== 'complete' &&
    !game?.pendingAdvanceAt &&
    !isAllInLocked &&
    actingPlayer?.userId === currentUser.id &&
    currentGamePlayer?.status === 'active'
  const callAmount = currentGamePlayer && game ? Math.max(0, game.currentBet - currentGamePlayer.bet) : 0
  const minimumRaiseTo =
    currentGamePlayer && game
      ? Math.min(
          currentGamePlayer.bet + currentGamePlayer.stack,
          game.currentBet + (game.lastRaiseAmount ?? game.bigBlind),
        )
      : 0
  const minimumRaiseAmount = currentGamePlayer ? Math.max(0, minimumRaiseTo - currentGamePlayer.bet) : 0
  const maxRaiseAmount = Math.max(0, currentGamePlayer?.stack ?? 0)

  const normalizedRaiseAmount = Math.min(raiseAmount, maxRaiseAmount)
  const canRaise =
    isMyTurn &&
    normalizedRaiseAmount > 0 &&
    (normalizedRaiseAmount >= minimumRaiseAmount || normalizedRaiseAmount === maxRaiseAmount)
  const championId = tournamentChampionId(room)
  const championName = championId ? users.find((user) => user.id === championId)?.username : null
  const cashWinnerId = room.mode === 'cash' && room.status === 'finished' && room.players.length === 1 ? room.players[0] : null
  const cashWinnerName = cashWinnerId ? users.find((user) => user.id === cashWinnerId)?.username : null
  const ranking = [...(game?.players ?? [])]
    .map((gamePlayer) => ({
      gamePlayer,
      user: users.find((user) => user.id === gamePlayer.userId),
    }))
    .filter((entry): entry is { gamePlayer: GamePlayer; user: User } => Boolean(entry.user))
    .sort((first, second) => second.gamePlayer.stack - first.gamePlayer.stack)
  const opponentSeats = game?.players
    .map((gamePlayer, originalIndex) => ({ gamePlayer, originalIndex }))
    .filter(({ gamePlayer }) => gamePlayer.userId !== currentUser.id)
    .sort((first, second) => {
      const playerCount = game?.players.length ?? 1
      const firstRelative = (first.originalIndex - currentPlayerIndex + playerCount) % playerCount
      const secondRelative = (second.originalIndex - currentPlayerIndex + playerCount) % playerCount

      return firstRelative - secondRelative
    }) ?? []
  const nextLevelAt =
    room.mode === 'tournament' && game
      ? game.levelStartedAt + (room.settings as TournamentSettings).levelMinutes * 60_000
      : null
  const secondsUntilNextLevel =
    nextLevelAt && game ? Math.max(0, Math.ceil((nextLevelAt - now) / 1000)) : null
  const countdown =
    secondsUntilNextLevel === null
      ? '--:--'
      : `${Math.floor(secondsUntilNextLevel / 60)}:${String(secondsUntilNextLevel % 60).padStart(2, '0')}`
  const isAllInCall = Boolean(currentGamePlayer && callAmount > 0 && callAmount >= currentGamePlayer.stack)
  const secondActionLabel = isAllInCall
    ? `ALL-IN ${money(currentGamePlayer?.stack ?? 0)}`
    : callAmount > 0
      ? `Call ${money(callAmount)}`
      : 'Check'
  const isFacingBet = (game?.currentBet ?? 0) > 0
  const multiplierOptions = isFacingBet
    ? [
        { label: '2x', value: 2 },
        { label: '2.5x', value: 2.5 },
        { label: '3x', value: 3 },
        { label: '5x', value: 5 },
      ]
    : [
        { label: '1/3', value: 1 / 3 },
        { label: '1/2', value: 1 / 2 },
        { label: '2/3', value: 2 / 3 },
        { label: 'pot', value: 1 },
      ]
  const tableRotationOffset = currentPlayerIndex >= 0 ? currentPlayerIndex : 0
  const isShowdownComplete = game?.phase === 'complete' && game.handSummary !== '他のプレイヤーが全員フォールド'
  const isRunoutReveal = game ? shouldRevealRunoutHands(game) : false
  const isBustedCashPlayer =
    room.mode === 'cash' &&
    game?.phase === 'complete' &&
    currentGamePlayer !== undefined &&
    currentGamePlayer.stack <= 0
  const isWaitingForNextHand = Boolean(game && !currentGamePlayer && room.players.includes(currentUser.id))
  const showWinBadge = Boolean(game?.phase === 'complete' && game.winnerIds.length > 0)
  const isDraw = Boolean(game?.phase === 'complete' && game.winnerIds.length > 1)
  const showSoloWinBadge = showWinBadge && !isDraw
  const [showBustedCashNotice, setShowBustedCashNotice] = useState(false)

  const [allInFlash, setAllInFlash] = useState(false)
  const prevAllInCount = useRef(0)
  const previousAllInHandId = useRef<string | null>(null)
  const previousHandId = useRef<string | null>(null)
  const previousCommunityCount = useRef(0)
  const previousLogCount = useRef(0)
  const previousCompletedHandId = useRef<string | null>(null)

  useEffect(() => {
    if (!game) return
    if (previousAllInHandId.current !== game.handId) {
      previousAllInHandId.current = game.handId
      setAllInFlash(false)
      prevAllInCount.current = game.players.filter(p => p.stack === 0 && p.committed > 0).length
      return
    }
    const allInCount = game.players.filter(p => p.stack === 0 && p.committed > 0).length
    const timeoutIds: number[] = []

    if (allInCount > prevAllInCount.current) {
      timeoutIds.push(window.setTimeout(() => setAllInFlash(false), 0))
      timeoutIds.push(window.setTimeout(() => setAllInFlash(true), 0))
      timeoutIds.push(window.setTimeout(() => setAllInFlash(false), 1000))
      playPokerSound('allIn')
    } else if (game.phase === 'complete') {
      timeoutIds.push(window.setTimeout(() => setAllInFlash(false), 0))
    }
    prevAllInCount.current = allInCount

    return () => {
      timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId))
    }
  }, [game])

  useEffect(() => {
    if (isBustedCashPlayer) {
      window.setTimeout(() => setShowBustedCashNotice(true), 0)
    }
  }, [isBustedCashPlayer])

  useEffect(() => {
    if (!game) return

    if (previousHandId.current !== game.handId) {
      previousHandId.current = game.handId
      previousCommunityCount.current = game.communityCards.length
      previousLogCount.current = game.log.length
      previousCompletedHandId.current = null
      playPokerSound('deal')
      return
    }

    if (game.log.length > previousLogCount.current) {
      const latestLog = game.log.at(-1) ?? ''

      if (latestLog.includes('フォールド')) playPokerSound('fold')
      else if (latestLog.includes('オールイン')) playPokerSound('allIn')
      else playPokerSound('action')
    }
    previousLogCount.current = game.log.length

    if (game.communityCards.length !== previousCommunityCount.current) {
      if (game.communityCards.length === 3) playPokerSound('flop')
      if (game.communityCards.length === 4) playPokerSound('turn')
      if (game.communityCards.length === 5) playPokerSound('river')
    }
    previousCommunityCount.current = game.communityCards.length

    if (game.phase === 'complete' && previousCompletedHandId.current !== game.handId) {
      previousCompletedHandId.current = game.handId
      playPokerSound(game.winnerIds.includes(currentUser.id) ? 'win' : 'loss')
    }
  }, [currentUser.id, game])

  const displayedCards = useMemo(() => game?.communityCards ?? [], [game?.communityCards])
  const winnerBestCards =
    game?.phase === 'complete'
      ? new Map(
          game.winnerIds.map((winnerId) => {
            const winnerPlayer = game.players.find((player) => player.userId === winnerId)

            return [
              winnerId,
              winnerPlayer
                ? bestHandCardSet([...winnerPlayer.holeCards, ...game.communityCards])
                : new Set<string>(),
            ] as const
          }),
        )
      : new Map<string, Set<string>>()
  const highlightedCommunityCards =
    game?.phase === 'complete'
      ? new Set(
          [...winnerBestCards.values()]
            .flatMap((cardSet) => [...cardSet])
            .filter((card) => game.communityCards.includes(card)),
        )
      : new Set<string>()
  const myHoleCards = currentGamePlayer?.holeCards.join(',') ?? ''
  const myHandRank =
    myHoleCards && displayedCards.length > 0
      ? solveHandLabel([...myHoleCards.split(','), ...displayedCards])
      : null

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 200)
    return () => window.clearInterval(intervalId)
  }, [])

  // isMyTurnに関わらず常に経過時間を計算することで全クライアントのタイマーを同期
  const turnElapsed = Math.min((now - (game?.turnStartedAt ?? now)) / 1000, TURN_SECONDS)

  const submitRaise = () => {
    if (!currentGamePlayer || !canRaise) return

    if (normalizedRaiseAmount === maxRaiseAmount && normalizedRaiseAmount < minimumRaiseAmount) {
      playPokerSound('allIn')
      onAction('allIn')
      setRaiseAmount(0)
      return
    }

    playPokerSound('action')
    onAction('raise', currentGamePlayer.bet + normalizedRaiseAmount)
    setRaiseAmount(0)
  }

  const submitMultiplierRaise = (multiplier: number) => {
    if (!game || !currentGamePlayer || !isMyTurn) return

    const currentStreetTotal = game.players.reduce((total, player) => total + Math.max(0, player.bet), 0)
    const baseBet = isFacingBet ? game.currentBet : game.pot + currentStreetTotal
    const targetBet = Math.max(
      currentGamePlayer.bet + minimumRaiseAmount,
      Math.round((baseBet * multiplier) / 100) * 100,
    )

    playPokerSound('action')
    onAction('raise', targetBet)
  }

  const submitAction = (action: GameAction) => {
    playPokerSound(action === 'allIn' ? 'allIn' : 'action')
    onAction(action)
  }

  const requestFold = () => {
    if (!isMyTurn) return

    if (callAmount === 0) {
      setShowFoldConfirm(true)
      return
    }

    submitAction('fold')
  }

  if (!game) {
    return (
      <section className="game-screen">
        <div className="panel form-panel">
          <h1>ゲーム準備中</h1>
          <p className="lead">ホストがゲームを開始するとテーブルが表示されます。</p>
        </div>
      </section>
    )
  }

  return (
    <section className="game-screen">
      {room.mode === 'cash' && (
        <button
          type="button"
          className="match-rank-button"
          aria-label="マッチランク表"
          onClick={() => setShowMatchRanks(true)}
        >
          凸
        </button>
      )}
      <button
        type="button"
        className="table-info-button"
        aria-label="ゲーム情報"
        onClick={() => setShowInfo((shown) => !shown)}
      >
        ⌕
      </button>
	      {showInfo && (
	        <div className="table-info-popover">
	          <span>Hand {game.handNumber ?? 1}</span>
	          <span>Level {game.level ?? 1}</span>
	          <span>Next {countdown}</span>
	          <button type="button" className="danger-button" onClick={onRequestEnd}>
	            {room.endAfterHand ? '終了予約済み' : 'ゲーム終了'}
	          </button>
	          <button type="button" className="ghost-button" onClick={onLeave}>
	            退出
	          </button>
	        </div>
	      )}
	      {isWaitingForNextHand && (
	        <p className="late-join-notice">参加しました。次のハンドから着席します。</p>
	      )}
	      {showMatchRanks && (
        <RankTableModal users={players} onClose={() => setShowMatchRanks(false)} />
      )}
	      <div className="poker-table">
	        <div className="table-center">
	          <div className="pot-display">POT {money(game.pot)}</div>
          <div className="community-cards">
            {displayedCards.map((card, idx) => (
              <span
	                className={`game-card ${cardClass(card)} ${
	                  isShowdownComplete && !isDraw
	                    ? highlightedCommunityCards.has(card)
	                      ? 'winning-card'
	                      : 'dimmed-card'
                    : ''
                }`}
                key={card}
                style={{ animationDelay: `${idx * 0.12}s` }}
              >
                {displayCard(card)}
              </span>
            ))}
            {Array.from({ length: 5 - displayedCards.length }).map((_, index) => (
              <span className="game-card hidden-card" key={`hidden-${index}`}>
                ?
              </span>
            ))}
          </div>
          {myHandRank && <div className="my-hand-rank">{myHandRank}</div>}
        </div>
        {opponentSeats.map(({ gamePlayer, originalIndex }, index) => {
          const player = players.find((candidate) => candidate.id === gamePlayer.userId)
          const isWinner = game.winnerIds.includes(gamePlayer.userId)
          const playerBestCards = winnerBestCards.get(gamePlayer.userId) ?? new Set<string>()
          const totalOpponents = Math.max(1, opponentSeats.length)
          const angle = totalOpponents === 1 ? 270 : 205 + (130 * index) / (totalOpponents - 1)
          const x = 50 + 42 * Math.cos((angle * Math.PI) / 180)
          const y = 40 + 30 * Math.sin((angle * Math.PI) / 180)
          const rotatedSeatIndex =
            game.players.length > 0
              ? ((originalIndex - tableRotationOffset + game.players.length) % game.players.length) + 1
              : originalIndex + 1

          if (!player) return null

          return (
            <div key={player.id}>
              <div
                className={`seat opponent-seat ${actingPlayer?.userId === player.id ? 'active-seat' : ''} ${
                  gamePlayer.status === 'folded' ? 'folded-seat' : ''
	                } ${showSoloWinBadge && isWinner ? 'winner-seat' : ''} ${isShowdownComplete && !isWinner && gamePlayer.status !== 'folded' ? 'loss-seat' : ''}`}
                style={{
                  '--seat-x': `${x}%`,
                  '--seat-y': `${y}%`,
                } as CSSProperties}
              >
                <strong className="seat-name">{player.username}</strong>
                <div className="avatar-container">
                  {gamePlayer.status === 'folded' && <div className="folded-overlay">Fold</div>}
                  {actingPlayer?.userId === player.id && (
                    <svg className="turn-timer-ring-svg" viewBox="0 0 100 100">
                      <circle cx="50" cy="50" r="48" className="turn-timer-ring-track" />
                      <circle cx="50" cy="50" r="48" className="turn-timer-ring-fill" strokeDasharray="301.59" style={{ strokeDashoffset: 301.59 * (turnElapsed / TURN_SECONDS) }} />
                    </svg>
                  )}
	                  {showWinBadge && isWinner && (
	                    <span className={`win-badge ${isDraw ? 'draw-badge' : ''}`}>{isDraw ? 'DRAW' : 'WIN'}</span>
	                  )}
                  {isShowdownComplete && !isWinner && gamePlayer.status !== 'folded' && (
                    <span className="loss-badge">LOSS</span>
                  )}
                  {(() => {
                    const role = roleForSeat(game, originalIndex)

                    return (
                      <span className={`role-badge ${roleClass(role)}`}>
                        {role || rotatedSeatIndex}
                      </span>
                    )
                  })()}
                  <Avatar user={player} size="small" />
                </div>
                <div className="seat-stack">
                  <div className="seat-stack-row">
                    {money(gamePlayer.stack)}
                    {showWinBadge && isWinner && (
                      <span className="win-payout-text">+{money(game.payouts?.[gamePlayer.userId] || 0)}</span>
                    )}
                  </div>
                </div>
                {(isShowdownComplete || isRunoutReveal) && gamePlayer.status !== 'folded' && (
                  <div className="showdown-info">
                    <div className="showdown-hand">
                      {gamePlayer.holeCards.map((card) => (
                        <span
                          className={`showdown-card ${cardClass(card)} ${
	                            isShowdownComplete && !isDraw
	                              ? isWinner && playerBestCards.has(card)
	                                ? 'winning-card'
	                                : 'dimmed-card'
                              : ''
                          }`}
                          key={card}
                        >
                          {displayCard(card)}
                        </span>
                      ))}
                    </div>
                    <div className="showdown-rank">
                      {solveHandLabel([...gamePlayer.holeCards, ...displayedCards]) ?? '判定待ち'}
                    </div>
                  </div>
                )}
              </div>
              {gamePlayer.lastAction === 'check' ? (
                <div className="action-text check-text" style={{ '--seat-x': `${x + (x < 50 ? 16 : -16)}%`, '--seat-y': `${y + 5}%` } as CSSProperties}>Check</div>
              ) : (
                <>
                  <ChipPile
                    amount={Math.max(0, gamePlayer.bet)}
                    className={`bet-chip-pile ${gamePlayer.lastAction === 'raise' ? 'raise-bet' : gamePlayer.lastAction === 'call' ? 'call-bet' : ''}`}
                    style={{
                      '--seat-x': `${x + (x < 50 ? 16 : -16)}%`,
                      '--seat-y': `${y + 5}%`,
                    } as CSSProperties}
                  />
                  {gamePlayer.stack === 0 && gamePlayer.committed > 0 && <div className="action-text all-in-text" style={{ '--seat-x': `${x + (x < 50 ? 26 : -26)}%`, '--seat-y': `${y + 5}%` } as CSSProperties}>ALL-IN</div>}
                  {gamePlayer.stack > 0 && gamePlayer.lastAction === 'call' && <div className="action-text check-text" style={{ '--seat-x': `${x + (x < 50 ? 26 : -26)}%`, '--seat-y': `${y + 5}%` } as CSSProperties}>Call</div>}
                  {gamePlayer.stack > 0 && gamePlayer.lastAction === 'raise' && <div className="action-text raise-text" style={{ '--seat-x': `${x + (x < 50 ? 26 : -26)}%`, '--seat-y': `${y + 5}%` } as CSSProperties}>Raise</div>}
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="game-bottom-strip">
        <div className="self-player">
          <strong className="self-name">{currentUser.username}</strong>
          <div className="avatar-container">
            {currentGamePlayer?.status === 'folded' && <div className="folded-overlay">Fold</div>}
            {isMyTurn && (
              <svg className="turn-timer-ring-svg" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="48" className="turn-timer-ring-track" />
                <circle cx="50" cy="50" r="48" className="turn-timer-ring-fill" strokeDasharray="301.59" style={{ strokeDashoffset: 301.59 * (turnElapsed / TURN_SECONDS) }} />
              </svg>
            )}
	            {showWinBadge && game.winnerIds.includes(currentUser.id) && (
	              <span className={`win-badge ${isDraw ? 'draw-badge' : ''}`}>{isDraw ? 'DRAW' : 'WIN'}</span>
	            )}
            {isShowdownComplete && !game.winnerIds.includes(currentUser.id) && currentGamePlayer?.status !== 'folded' && (
              <span className="loss-badge">LOSS</span>
            )}
            {currentPlayerIndex >= 0 && (() => {
              const role = roleForSeat(game, currentPlayerIndex)

              return (
                <span className={`role-badge self-role-badge ${roleClass(role)}`}>
                  {role || 'ME'}
                </span>
              )
            })()}
            <span
              className={
	                showSoloWinBadge && game.winnerIds.includes(currentUser.id)
                  ? 'win-avatar-wrap'
                  : isShowdownComplete && !game.winnerIds.includes(currentUser.id) && currentGamePlayer?.status !== 'folded'
                    ? 'loss-avatar-wrap'
                    : ''
              }
            >
              <Avatar user={currentUser} size="small" />
            </span>
          </div>
          <div className="self-stack-text">
            <div className="seat-stack-row">
              {money(currentGamePlayer?.stack ?? currentUser.chips)}
              {showWinBadge && game.winnerIds.includes(currentUser.id) && (
                <span className="win-payout-text">+{money(game.payouts?.[currentUser.id] || 0)}</span>
              )}
            </div>
          </div>
        </div>
        <div className="self-hand">
          {(currentGamePlayer?.holeCards ?? []).map((card) => (
            <span
	              className={`self-card ${cardClass(card)} ${
	                isShowdownComplete && !isDraw
	                  ? game.winnerIds.includes(currentUser.id) && (winnerBestCards.get(currentUser.id)?.has(card) ?? false)
	                    ? 'winning-card'
                    : 'dimmed-card'
                  : ''
              }`}
              key={card}
            >
              {displayCard(card)}
            </span>
          ))}
        </div>
        <div className="action-bar arc-action-bar">
          <div className="raise-slider">
            <span className="raise-amount-text">Raise {money(normalizedRaiseAmount)}</span>
            <ArcSlider
              min={0}
              max={maxRaiseAmount}
              step={100}
              value={normalizedRaiseAmount}
              multiplierOptions={multiplierOptions}
              onChange={(v: number) => setRaiseAmount(v)}
              onEnd={submitRaise}
              onMultiplier={submitMultiplierRaise}
              disabled={!isMyTurn}
            />
          </div>
          <div className="action-buttons">
            <button type="button" onClick={requestFold} disabled={!isMyTurn}>
              Fold
            </button>
            <button
              type="button"
              className={isAllInCall ? 'danger-button all-in-call-button' : 'primary-button'}
              onClick={() => submitAction(isAllInCall ? 'allIn' : callAmount > 0 ? 'call' : 'check')}
              disabled={!isMyTurn}
            >
              {secondActionLabel}
            </button>
          </div>
        </div>
      </div>
      {currentGamePlayer?.lastAction === 'check' ? (
         <div className="action-text check-text self-check-text">Check</div>
      ) : (
        <>
          <ChipPile amount={Math.max(0, currentGamePlayer?.bet ?? 0)} className={`self-bet-pile ${currentGamePlayer?.lastAction === 'raise' ? 'raise-bet' : currentGamePlayer?.lastAction === 'call' ? 'call-bet' : ''}`} />
          {currentGamePlayer?.stack === 0 && currentGamePlayer?.committed > 0 && <div className="action-text all-in-text self-action-label-right">ALL-IN</div>}
          {currentGamePlayer?.stack !== 0 && currentGamePlayer?.lastAction === 'call' && <div className="action-text check-text self-action-label-right">Call</div>}
          {currentGamePlayer?.stack !== 0 && currentGamePlayer?.lastAction === 'raise' && <div className="action-text raise-text self-action-label-right">Raise</div>}
        </>
      )}
      {allInFlash && <div className="all-in-flash">ALL-IN</div>}
      {showFoldConfirm && isMyTurn && callAmount === 0 && (
        <div className="fold-confirm-overlay" role="dialog" aria-modal="true">
          <div className="fold-confirm-panel">
            <p>Checkできますが本当にFoldしますか？</p>
            <div className="fold-confirm-actions">
              <button
                type="button"
                className="danger-button"
                onClick={() => {
                  setShowFoldConfirm(false)
                  submitAction('fold')
                }}
              >
                はいFold
              </button>
              <button type="button" className="primary-button" onClick={() => setShowFoldConfirm(false)}>
                いいえ
              </button>
            </div>
          </div>
        </div>
      )}
      {showBustedCashNotice && (
        <div className="ranking-overlay">
          <div className="ranking-panel">
            <p className="eyebrow">chip reset</p>
            <h1>チップがなくなりました</h1>
            <p className="lead">
              所持チップが{money(INITIAL_CHIPS)}に回復します。ランクは所持チップ額に応じて更新されます。
            </p>
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                setShowBustedCashNotice(false)
                onHome()
              }}
            >
              ホームに戻る
            </button>
          </div>
        </div>
      )}
      {room.status === 'finished' && (
        <div className="ranking-overlay">
          <div className="ranking-panel">
            <p className="eyebrow">{championName ? 'tournament complete' : cashWinnerName ? 'cash game complete' : 'game complete'}</p>
            <h1>{cashWinnerName ? `${cashWinnerName} 優勝` : 'チップ順位'}</h1>
            <div className="ranking-list">
              {ranking.map(({ gamePlayer, user }, index) => (
                <div className="ranking-row" key={user.id}>
                  <span>{index + 1}</span>
                  <Avatar user={user} size="small" />
                  <strong>{user.username}</strong>
                  <span>{money(gamePlayer.stack)}</span>
                </div>
              ))}
            </div>
            <button type="button" className="primary-button" onClick={onHome}>
              ホームに戻る
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function avatarStarBadge(user: User) {
  const recoveryStars = Math.max(0, user.recoveryStars ?? 0)

  if (recoveryStars > 0) {
    return {
      kind: 'red' as const,
      label: recoveryStars === 1 ? '★' : `★${recoveryStars - 1}`,
    }
  }

  const kingStars = blackKingStarCount(user.chips)

  if (kingStars > 0) {
    return {
      kind: 'yellow' as const,
      label: `★${kingStars}`,
    }
  }

  return null
}

function Avatar({ user, size }: { user: User; size: 'small' | 'medium' | 'large' }) {
  const starBadge = avatarStarBadge(user)

  return (
    <span className={`avatar avatar-${size} rank-${user.rank}`}>
      <img src={user.avatar} alt={`${user.username} icon`} />
      {starBadge && (
        <span className={`rank-star-badge rank-star-badge-${starBadge.kind}`}>{starBadge.label}</span>
      )}
    </span>
  )
}

export default App
