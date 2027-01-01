import { runAdvanceTurn } from '../../src/hooks/useEvents/advanceTurnFlow';
import type { EventContext, GameState, GameStateUpdate, ScheduledEvent, Stats } from '../../src/types';
import { getInitialGameState, getInitialStats } from '../../src/utils/gameUtils';

jest.mock('../../src/animations/HapticFeedback', () => ({
  ageTransitionHaptic: jest.fn(),
}));

// 7-17 yaşta her 5 turda bir karne turu gelir; sınavlar girilmemişse o tur Sınav Dönemi açılır.
// Aynı turda zorunlu bir zamanlanmış olay ya da kriz olayı gelirse Sınav Dönemi kaybolmamalı
// (hedef olayı yolu zaten koruyordu; Y-030 #7).
const reportCardTurnAt10 = (overrides: Partial<GameState> = {}): { gameState: GameState; stats: Stats } => {
  const initial = getInitialGameState();
  return {
    stats: getInitialStats(),
    gameState: {
      ...initial,
      age: 10,
      turn: 49, // bir sonraki tur 50: karne turu
      totalTurns: 49,
      examsTakenThisYear: [],
      isExamPeriod: false,
      pendingReportCard: false,
      lastBurdenRisk: 0,
      ...overrides,
    } as GameState,
  };
};

const advance = (
  gameState: GameState,
  stats: Stats,
  burdenRisk = 0,
): GameStateUpdate => {
  let committed: { newGameState: GameStateUpdate } | null = null;
  runAdvanceTurn({
    gameState,
    stats,
    advanceTurnInContext: updates => { committed = updates; },
    showFloatingText: jest.fn(),
    buildEventContext: () => ({ age: gameState.age, personality: gameState.personality, stats } as EventContext),
    buildScheduledConditionContext: () => ({}) as never,
    getBurdenRisk: () => burdenRisk,
    getCachedEligibleEvents: () => [],
    logSelectedEventAnalytics: jest.fn(),
  });
  expect(committed).not.toBeNull();
  return committed!.newGameState;
};

describe('exam period on the report-card turn', () => {
  it('opens the exam period when nothing else interrupts (baseline)', () => {
    const { gameState, stats } = reportCardTurnAt10();
    const update = advance(gameState, stats);
    expect(update.isExamPeriod).toBe(true);
  });

  it('keeps the exam period when a forced scheduled event is due the same turn', () => {
    const forced: ScheduledEvent = {
      id: 'test_forced_echo',
      eventId: 'tr_ninni',
      remainingTurns: 1,
      priority: 999,
    };
    const { gameState, stats } = reportCardTurnAt10({ scheduledEvents: [forced] });
    const update = advance(gameState, stats);
    expect(update.phase).toBe('EVENT');
    expect(update.currentEvent?.id).toBe('tr_ninni');
    expect(update.isExamPeriod).toBe(true);
  });

  it('keeps the exam period when a crisis event triggers the same turn', () => {
    const { gameState, stats } = reportCardTurnAt10();
    const update = advance(gameState, stats, 90); // 85 eşiğini ilk kez geçer
    expect(update.phase).toBe('EVENT');
    expect(update.isExamPeriod).toBe(true);
  });
});
