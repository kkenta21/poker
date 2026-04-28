import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties, FormEvent, ReactNode } from 'react'
import { doc, getDoc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore'
import { Hand } from 'pokersolver'
import './App.css'
import { db, firebaseEnabled } from './firebase'

type RankColor =
  | 'white'
  | 'gold'
  | 'silver'
  | 'emerald'
  | 'purple'
  | 'green'
  | 'red'
  | 'black'

type User = {
  id: string
  username: string
  passcodeHash: string
  avatar: string
  rank: RankColor
  chips: number
  friends: string[]
  incomingRequests: string[]
  outgoingRequests: string[]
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
  mode: 'cash' | 'tournament'
  status: 'waiting' | 'playing' | 'finished'
  endAfterHand?: boolean
  players: string[]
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
}

type GameState = {
  handId: string
  handNumber: number
  startedAt: number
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
}

type Screen =
  | 'login'
  | 'register'
  | 'home'
  | 'create'
  | 'cash'
  | 'tournament'
  | 'join'
  | 'lobby'
  | 'friends'
  | 'addFriend'
  | 'game'

const STORAGE_KEY = 'poker-app-state-v1'
const FIRESTORE_STATE_PATH = ['pokerRooms', 'main'] as const
const INITIAL_CHIPS = 30000
const ranks: RankColor[] = [
  'white',
  'gold',
  'silver',
  'emerald',
  'purple',
  'green',
  'red',
  'black',
]

const rankLabels: Record<RankColor, string> = {
  white: 'ホワイト',
  gold: 'ゴールド',
  silver: 'シルバー',
  emerald: 'エメラルド',
  purple: 'パープル',
  green: 'グリーン',
  red: 'レッド',
  black: 'ブラック',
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
    rank: 'emerald',
    chips: 84500,
    friends: ['FRD-1001'],
    incomingRequests: [],
    outgoingRequests: [],
  },
]

type PersistedState = {
  users: User[]
  rooms: Room[]
  currentUserId: string | null
}

type SharedState = {
  users: User[]
  rooms: Room[]
}

type LegacyUser = User & {
  passcode?: string
}

const emptyCashSettings: CashSettings = {
  maxPlayers: 6,
  smallBlind: 100,
  bigBlind: 200,
  ante: 0,
  roomName: '',
  roomPassword: '',
}

const emptyTournamentSettings: TournamentSettings = {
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

function loadState(): PersistedState {
  const saved = localStorage.getItem(STORAGE_KEY)

  if (!saved) {
    return {
      users: demoUsers,
      rooms: [],
      currentUserId: null,
    }
  }

  try {
    return JSON.parse(saved) as PersistedState
  } catch {
    return {
      users: demoUsers,
      rooms: [],
      currentUserId: null,
    }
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
  }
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
  if (seatIndex === game.dealerIndex) return 'BTN'
  if (seatIndex === game.smallBlindIndex) return 'SB'
  if (seatIndex === game.bigBlindIndex) return 'BB'

  return ''
}

function ChipPile({
  amount,
  className = '',
  style,
}: {
  amount: number
  className?: string
  style?: CSSProperties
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
      <span className="chip-amount">{money(amount)}</span>
    </span>
  )
}

function cardClass(card: string) {
  return card.endsWith('h') || card.endsWith('d') ? 'red-card' : 'black-card'
}

function getBlindConfig(room: Room, level = 1) {
  if (room.mode === 'cash') {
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

function nextSeatIndex(players: GamePlayer[], currentIndex: number) {
  for (let offset = 1; offset <= players.length; offset += 1) {
    const index = (currentIndex + offset) % players.length
    const player = players[index]

    if (player.status === 'active' && player.stack > 0) return index
  }

  return currentIndex
}

function nextPlayableSeatIndex(players: GamePlayer[], currentIndex: number) {
  for (let offset = 1; offset <= players.length; offset += 1) {
    const index = (currentIndex + offset) % players.length
    const player = players[index]

    if (player.stack > 0 && player.status !== 'out') return index
  }

  return currentIndex
}

function activeContenders(players: GamePlayer[]) {
  return players.filter((player) => player.status !== 'folded' && player.status !== 'out')
}

function canContinueBetting(players: GamePlayer[]) {
  return players.some((player) => player.status === 'active' && player.stack > 0)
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

  const collect = (playerIndex: number, amount: number) => {
    const player = players[playerIndex]
    if (!player || player.status === 'out') return
    const paid = Math.min(player.stack, amount)

    player.stack -= paid
    player.bet += paid
    player.committed += paid
    pot += paid

    if (player.stack === 0 && player.status === 'active') {
      player.status = 'allIn'
    }
  }

  players.forEach((player, index) => {
    if (ante > 0 && player.status !== 'out') collect(index, ante)
  })

  collect(smallBlindIndex, smallBlind)
  collect(bigBlindIndex, bigBlind)

  return {
    handId: makeId('HAND'),
    handNumber: (previousGame?.handNumber ?? 0) + 1,
    startedAt: now,
    phase: 'preflop' as const,
    deck,
    communityCards: [],
    pot,
    dealerIndex,
    smallBlindIndex,
    bigBlindIndex,
    currentTurnIndex: nextSeatIndex(players, bigBlindIndex),
    currentBet: Math.max(players[smallBlindIndex].bet, players[bigBlindIndex].bet),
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
  if (nextChips > 0) {
    return { ...user, chips: nextChips }
  }

  const currentRankIndex = ranks.indexOf(user.rank)
  const nextRank = ranks[Math.max(0, currentRankIndex - 1)] ?? user.rank

  return {
    ...user,
    rank: nextRank,
    chips: INITIAL_CHIPS,
  }
}

function settleCashGameUsers(users: User[], game: GameState) {
  if (game.phase !== 'complete') return users

  return users.map((user) => {
    const player = game.players.find((candidate) => candidate.userId === user.id)

    if (!player) return user

    return normalizeUserChips(user, player.stack)
  })
}

function nextHandPlayableCount(room: Room, users: User[]) {
  if (room.mode === 'tournament' && room.game) {
    return room.game.players.filter((player) => player.stack > 0).length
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
  const winner = activeContenders(game.players)[0]

  if (!winner) return game

  const players = game.players.map((player) =>
    player.userId === winner.userId ? { ...player, stack: player.stack + game.pot } : player,
  )

  return {
    ...game,
    phase: 'complete' as const,
    completedAt: Date.now(),
    pot: 0,
    players,
    winnerIds: [winner.userId],
    handSummary: '他のプレイヤーが全員フォールド',
    log: [...game.log, 'フォールドにより勝者が確定しました。'],
  }
}

function buildSidePots(players: GamePlayer[]) {
  const levels = [...new Set(players.map((player) => player.committed ?? 0).filter((amount) => amount > 0))]
    .sort((first, second) => first - second)
  let previousLevel = 0

  return levels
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
}

function showdown(game: GameState) {
  const contenders = activeContenders(game.players)
  const solved = contenders.map((player) => ({
    userId: player.userId,
    hand: Hand.solve([...player.holeCards, ...game.communityCards]),
  }))
  const sidePots = buildSidePots(game.players)
  const payouts = new Map<string, number>()
  const allWinnerIds = new Set<string>()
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
      payouts.set(winnerId, (payouts.get(winnerId) ?? 0) + share + (remainder > 0 ? 1 : 0))
      allWinnerIds.add(winnerId)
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
    players,
    winnerIds: [...allWinnerIds],
    handSummary: summary,
    log: [...game.log, `ショーダウン: ${summary}`, `サイドポット ${sidePots.length}件を精算しました。`],
  }
}

function advanceStreet(game: GameState) {
  const players = game.players.map((player) => ({
    ...player,
    bet: 0,
    committed: player.committed ?? player.bet ?? 0,
  }))
  let nextGame: GameState = {
    ...game,
    players,
    currentBet: 0,
    actedPlayerIds: [],
  }

  if (!canContinueBetting(players)) {
    while (nextGame.communityCards.length < 5) {
      nextGame = revealCards(nextGame, 1)
    }

    return showdown({ ...nextGame, phase: 'showdown' })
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

  return {
    ...nextGame,
    currentTurnIndex: nextSeatIndex(nextGame.players, nextGame.dealerIndex),
    log: [...nextGame.log, `${phaseLabel(nextGame.phase)}へ進行しました。`],
  }
}

function isBettingRoundComplete(game: GameState) {
  const contenders = activeContenders(game.players)
  const activePlayers = contenders.filter((player) => player.status === 'active')

  if (contenders.length <= 1) return true
  if (activePlayers.length === 0) return true

  return activePlayers.every(
    (player) => player.bet === game.currentBet && game.actedPlayerIds.includes(player.userId),
  )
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
  if (game.phase === 'complete') return game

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

  if (action === 'fold') {
    player.status = 'folded'
    logEntry = 'フォールド'
  } else if (action === 'check') {
    if (player.bet !== currentBet) return game
    logEntry = 'チェック'
  } else if (action === 'call') {
    const paid = pay(currentBet - player.bet)
    logEntry = `${money(paid)} コール`
  } else if (action === 'raise') {
    const minimumRaiseTo = currentBet + game.bigBlind
    const targetBet = Math.max(raiseTo ?? minimumRaiseTo, minimumRaiseTo)
    pay(targetBet - player.bet)
    currentBet = Math.max(currentBet, player.bet)
    actedPlayerIds = [userId]
    logEntry = `${money(player.bet)} までレイズ`
  } else if (action === 'allIn') {
    const paid = pay(player.stack)

    if (player.bet > currentBet) {
      currentBet = player.bet
      actedPlayerIds = [userId]
    }

    logEntry = `${money(paid)} オールイン`
  }

  const nextGame = {
    ...game,
    players,
    pot: game.pot + players.reduce((total, nextPlayer, index) => {
      const previous = game.players[index]

      return total + Math.max(0, nextPlayer.bet - previous.bet)
    }, 0),
    currentBet,
    actedPlayerIds,
    log: [...game.log, logEntry],
  }

  if (activeContenders(players).length === 1) {
    return finishWithSingleWinner(nextGame)
  }

  if (isBettingRoundComplete(nextGame)) {
    return advanceStreet(nextGame)
  }

  return {
    ...nextGame,
    currentTurnIndex: nextSeatIndex(nextGame.players, game.currentTurnIndex),
  }
}

function App() {
  const [state, setState] = useState<PersistedState>(() => loadState())
  const [screen, setScreen] = useState<Screen>(state.currentUserId ? 'home' : 'login')
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [syncStatus, setSyncStatus] = useState(
    firebaseEnabled ? 'オンライン同期に接続中' : 'ローカルモード',
  )

  const currentUser = state.users.find((user) => user.id === state.currentUserId) ?? null
  const activeRoom = state.rooms.find((room) => room.id === activeRoomId) ?? null

  useEffect(() => {
    if (!db) return

    const stateRef = doc(db, ...FIRESTORE_STATE_PATH)

    getDoc(stateRef)
      .then((snapshot) => {
        if (!snapshot.exists()) {
          const initial = loadState()
          return setDoc(stateRef, {
            ...toSharedState(initial),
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
          const next = {
            ...current,
            users: data.users ?? [],
            rooms: data.rooms ?? [],
          }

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

  const persist = (next: PersistedState) => {
    setState(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))

    if (db) {
      setDoc(doc(db, ...FIRESTORE_STATE_PATH), {
        ...toSharedState(next),
        updatedAt: serverTimestamp(),
      }).catch(() => {
        setSyncStatus('オンライン同期に保存できません')
      })
    }
  }

  const goBack = () => {
    setMessage('')
    const nextByScreen: Partial<Record<Screen, Screen>> = {
      register: 'login',
      create: 'home',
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
    setScreen('home')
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
      rank: 'silver',
      chips: INITIAL_CHIPS,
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
    setScreen('login')
  }

  const createRoom = (mode: Room['mode'], settings: CashSettings | TournamentSettings) => {
    if (!currentUser) return

    const room: Room = {
      id: makeId('ROOM'),
      hostId: currentUser.id,
      mode,
      status: 'waiting',
      players: [currentUser.id],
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
    const roomName = String(form.get('roomName') ?? '').trim()
    const roomPassword = String(form.get('roomPassword') ?? '')
    const room = state.rooms.find(
      (candidate) =>
        candidate.settings.roomName === roomName &&
        candidate.settings.roomPassword === roomPassword &&
        candidate.status === 'waiting',
    )

    if (!room) {
      setMessage('参加できる部屋が見つかりません。')
      return
    }

    if (room.players.includes(currentUser.id)) {
      setActiveRoomId(room.id)
      setScreen('lobby')
      return
    }

    if (room.players.length >= room.settings.maxPlayers) {
      setMessage('この部屋は満席です。')
      return
    }

    const rooms = state.rooms.map((candidate) =>
      candidate.id === room.id
        ? { ...candidate, players: [...candidate.players, currentUser.id] }
        : candidate,
    )

    persist({ ...state, rooms })
    setActiveRoomId(room.id)
    setMessage('')
    setScreen('lobby')
  }

  const startGame = () => {
    if (!activeRoom || !currentUser || activeRoom.hostId !== currentUser.id) return
    if (activeRoom.players.length < 2) {
      setMessage('ゲーム開始には2人以上の参加が必要です。')
      return
    }

    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id
        ? { ...room, status: 'playing' as const, game: createGameState(room, state.users) }
        : room,
    )

    persist({ ...state, rooms })
    setScreen('game')
  }

  const handleGameAction = (action: GameAction, raiseTo?: number) => {
    if (!activeRoom?.game || !currentUser) return

    const updatedGame = applyGameAction(activeRoom.game, currentUser.id, action, raiseTo)
    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id ? { ...room, game: updatedGame } : room,
    )
    const users =
      activeRoom.mode === 'cash' && updatedGame.phase === 'complete'
        ? settleCashGameUsers(state.users, updatedGame)
        : state.users

    persist({ ...state, users, rooms })
  }

  const startNextHand = () => {
    if (!activeRoom?.game || !currentUser || activeRoom.hostId !== currentUser.id) return
    if (activeRoom.game.phase !== 'complete') return

    const users =
      activeRoom.mode === 'cash' ? settleCashGameUsers(state.users, activeRoom.game) : state.users

    if (activeRoom.endAfterHand) {
      finishActiveRoom(users)
      return
    }

    if (nextHandPlayableCount(activeRoom, users) < 2) {
      if (activeRoom.mode === 'tournament') {
        const rooms = state.rooms.map((room) =>
          room.id === activeRoom.id ? { ...room, status: 'finished' as const } : room,
        )

        persist({ ...state, users, rooms })
        setMessage('')
        return
      }

      setMessage('次のハンドを開始できるプレイヤーが2人未満です。')
      return
    }

    const rooms = state.rooms.map((room) =>
      room.id === activeRoom.id
        ? {
            ...room,
            game: createGameState(room, users, activeRoom.game),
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
    }, 1000)

    return () => window.clearTimeout(timeoutId)
    // The host-only timeout intentionally follows the latest synced room snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom?.endAfterHand, activeRoom?.game?.handId, activeRoom?.game?.phase, activeRoom?.status, currentUser?.id])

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
      {screen !== 'login' && screen !== 'register' && screen !== 'game' && (
        <TopBar user={currentUser} syncStatus={syncStatus} onBack={goBack} onLogout={logout} />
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
          onCreate={() => setScreen('create')}
          onJoin={() => setScreen('join')}
          onFriends={() => setScreen('friends')}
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
        <p className="lead">初期ランクはシルバー、所持チップは {money(INITIAL_CHIPS)} です。</p>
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

function HomeScreen({
  user,
  onCreate,
  onJoin,
  onFriends,
}: {
  user: User
  onCreate: () => void
  onJoin: () => void
  onFriends: () => void
}) {
  return (
    <section className="screen home-screen">
      <div className="hero-band">
        <Avatar user={user} size="large" />
        <div>
          <p className="eyebrow">home</p>
          <h1>{user.username}</h1>
          <p className="lead">
            {rankLabels[user.rank]}ランク · 所持チップ {money(user.chips)}
          </p>
        </div>
      </div>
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
  const [settings, setSettings] = useState<CashSettings>(emptyCashSettings)

  return (
    <CreateForm title="キャッシュゲーム作成" onSubmit={() => onCreate(settings)}>
      <NumberInput label="最大参加人数" value={settings.maxPlayers} onChange={(maxPlayers) => setSettings({ ...settings, maxPlayers })} min={2} />
      <NumberInput label="SB ($)" value={settings.smallBlind} onChange={(smallBlind) => setSettings({ ...settings, smallBlind })} min={1} />
      <NumberInput label="BB ($)" value={settings.bigBlind} onChange={(bigBlind) => setSettings({ ...settings, bigBlind })} min={1} />
      <NumberInput label="Ante ($)" value={settings.ante} onChange={(ante) => setSettings({ ...settings, ante })} min={0} />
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
  const [settings, setSettings] = useState<TournamentSettings>(emptyTournamentSettings)

  return (
    <CreateForm title="トーナメント作成" onSubmit={() => onCreate(settings)}>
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
}: {
  title: string
  children: ReactNode
  onSubmit: () => void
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
        <button type="submit" className="primary-button">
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
  value: number
  onChange: (value: number) => void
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
        onChange={(event) => onChange(Number(event.target.value))}
        required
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
  const [now, setNow] = useState(() => Date.now())
  const players = room.players
    .map((id) => users.find((user) => user.id === id))
    .filter((user): user is User => Boolean(user))
  const game = room.game
  const actingPlayer = game?.players[game.currentTurnIndex] ?? null
  const currentGamePlayer = game?.players.find((player) => player.userId === currentUser.id)
  const currentPlayerIndex = game?.players.findIndex((player) => player.userId === currentUser.id) ?? -1
  const isMyTurn =
    Boolean(game) &&
    game?.phase !== 'complete' &&
    actingPlayer?.userId === currentUser.id &&
    currentGamePlayer?.status === 'active'
  const callAmount = currentGamePlayer && game ? Math.max(0, game.currentBet - currentGamePlayer.bet) : 0
  const minimumRaiseTo =
    currentGamePlayer && game ? Math.min(currentGamePlayer.bet + currentGamePlayer.stack, game.currentBet + game.bigBlind) : 0
  const minimumRaiseAmount = currentGamePlayer ? Math.max(0, minimumRaiseTo - currentGamePlayer.bet) : 0
  const maxRaiseAmount = Math.max(0, currentGamePlayer?.stack ?? 0)
  const normalizedRaiseAmount = Math.min(raiseAmount, maxRaiseAmount)
  const canRaise =
    isMyTurn &&
    normalizedRaiseAmount > 0 &&
    (normalizedRaiseAmount >= minimumRaiseAmount || normalizedRaiseAmount === maxRaiseAmount)
  const championId = tournamentChampionId(room)
  const championName = championId ? users.find((user) => user.id === championId)?.username : null
  const ranking = [...(game?.players ?? [])]
    .map((gamePlayer) => ({
      gamePlayer,
      user: users.find((user) => user.id === gamePlayer.userId),
    }))
    .filter((entry): entry is { gamePlayer: GamePlayer; user: User } => Boolean(entry.user))
    .sort((first, second) => second.gamePlayer.stack - first.gamePlayer.stack)
  const opponentSeats = game?.players
    .map((gamePlayer, originalIndex) => ({ gamePlayer, originalIndex }))
    .filter(({ gamePlayer }) => gamePlayer.userId !== currentUser.id) ?? []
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
  const secondActionLabel = callAmount > 0 ? `Call ${money(callAmount)}` : 'Check'
  const tableRotationOffset = currentPlayerIndex >= 0 ? currentPlayerIndex : 0
  const showWinBadge = Boolean(
    game?.completedAt && now - game.completedAt < 1000 && game.winnerIds.length > 0,
  )

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(Date.now()), 1000)

    return () => window.clearInterval(intervalId)
  }, [])

  const submitRaise = () => {
    if (!currentGamePlayer || !canRaise) return

    if (normalizedRaiseAmount === maxRaiseAmount && normalizedRaiseAmount < minimumRaiseAmount) {
      onAction('allIn')
      setRaiseAmount(0)
      return
    }

    onAction('raise', currentGamePlayer.bet + normalizedRaiseAmount)
    setRaiseAmount(0)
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
        </div>
      )}
      <div className="poker-table">
        <div className="table-center">
          <div className="phase-label">{phaseLabel(game.phase)}</div>
          <div className="community-cards">
            {game.communityCards.map((card) => (
              <span className={`game-card ${cardClass(card)}`} key={card}>
                {displayCard(card)}
              </span>
            ))}
            {Array.from({ length: 5 - game.communityCards.length }).map((_, index) => (
              <span className="game-card hidden-card" key={`hidden-${index}`}>
                ?
              </span>
            ))}
          </div>
          <div className="pot-row">
            <ChipPile amount={game.pot} className="pot-chip-pile" />
            <div className="pot-display">POT {money(game.pot)}</div>
          </div>
        </div>
        {opponentSeats.map(({ gamePlayer, originalIndex }, index) => {
          const player = players.find((candidate) => candidate.id === gamePlayer.userId)
          const isWinner = game.winnerIds.includes(gamePlayer.userId)
          const totalOpponents = Math.max(1, opponentSeats.length)
          const angle = totalOpponents === 1 ? 270 : 205 + (130 * index) / (totalOpponents - 1)
          const x = 50 + 42 * Math.cos((angle * Math.PI) / 180)
          const y = 50 + 36 * Math.sin((angle * Math.PI) / 180)
          const rotatedSeatIndex =
            game.players.length > 0
              ? ((originalIndex - tableRotationOffset + game.players.length) % game.players.length) + 1
              : originalIndex + 1

          if (!player) return null

          return (
            <div key={player.id}>
              <ChipPile
                amount={gamePlayer.stack}
                className="seat-stack-pile"
                style={{
                  '--seat-x': `${x - 9}%`,
                  '--seat-y': `${y}%`,
                } as CSSProperties}
              />
              <div
                className={`seat opponent-seat ${actingPlayer?.userId === player.id ? 'active-seat' : ''} ${
                  gamePlayer.status === 'folded' ? 'folded-seat' : ''
                } ${isWinner ? 'winner-seat' : ''}`}
                style={{
                  '--seat-x': `${x}%`,
                  '--seat-y': `${y}%`,
                } as CSSProperties}
              >
                {showWinBadge && isWinner && <span className="win-badge">WIN</span>}
                <span className="role-badge">{roleForSeat(game, originalIndex) || rotatedSeatIndex}</span>
                <Avatar user={player} size="small" />
                <strong>{player.username}</strong>
                <span>{money(gamePlayer.stack)}</span>
                {game.phase === 'complete' && (
                  <div className="showdown-hand">
                    {gamePlayer.holeCards.map((card) => (
                      <span className={`showdown-card ${cardClass(card)}`} key={card}>
                        {displayCard(card)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <ChipPile
                amount={gamePlayer.bet}
                className="bet-chip-pile"
                style={{
                  '--seat-x': `${x + (50 - x) * 0.35}%`,
                  '--seat-y': `${y + (50 - y) * 0.35}%`,
                } as CSSProperties}
              />
            </div>
          )
        })}
      </div>
      <div className="self-player">
        {showWinBadge && game.winnerIds.includes(currentUser.id) && <span className="win-badge">WIN</span>}
        {currentPlayerIndex >= 0 && <span className="role-badge">{roleForSeat(game, currentPlayerIndex) || 'ME'}</span>}
        <ChipPile amount={currentGamePlayer?.stack ?? currentUser.chips} className="self-stack-pile" />
        <Avatar user={currentUser} size="small" />
        <div>
          <strong>{currentUser.username}</strong>
          <span>{money(currentGamePlayer?.stack ?? currentUser.chips)}</span>
        </div>
      </div>
      <div className="self-hand">
        {(currentGamePlayer?.holeCards ?? []).map((card) => (
          <span className={`self-card ${cardClass(card)}`} key={card}>
            {displayCard(card)}
          </span>
        ))}
      </div>
      <ChipPile amount={currentGamePlayer?.bet ?? 0} className="self-bet-pile" />
      {room.status === 'finished' && (
        <div className="ranking-overlay">
          <div className="ranking-panel">
            <p className="eyebrow">{championName ? 'tournament complete' : 'game complete'}</p>
            <h1>チップ順位</h1>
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
      <div className="action-bar">
        <label className="raise-slider">
          <span>Raise {money(normalizedRaiseAmount)}</span>
          <input
            type="range"
            min="0"
            max={maxRaiseAmount}
            step="100"
            value={normalizedRaiseAmount}
            onChange={(event) => setRaiseAmount(Number(event.target.value))}
            onPointerUp={submitRaise}
            onTouchEnd={submitRaise}
            disabled={!isMyTurn}
          />
        </label>
        <div className="action-buttons">
          <button type="button" onClick={() => onAction('fold')} disabled={!isMyTurn}>
            Fold
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => onAction(callAmount > 0 ? 'call' : 'check')}
            disabled={!isMyTurn}
          >
            {secondActionLabel}
          </button>
        </div>
        <button
          type="button"
          className="leave-table-button"
          onClick={onLeave}
          aria-label={isHost ? '部屋を閉じる' : '退室'}
        >
          ×
        </button>
      </div>
      {!isMyTurn && game.phase !== 'complete' && (
        <p className="hint">
          {actingPlayer
            ? `${users.find((user) => user.id === actingPlayer.userId)?.username ?? 'プレイヤー'} のアクション待ち`
            : '進行待ち'}
        </p>
      )}
    </section>
  )
}

function Avatar({ user, size }: { user: User; size: 'small' | 'medium' | 'large' }) {
  return (
    <span className={`avatar avatar-${size} rank-${user.rank}`}>
      <img src={user.avatar} alt={`${user.username} icon`} />
    </span>
  )
}

export default App
