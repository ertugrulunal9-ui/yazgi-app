import React, { useCallback, useMemo, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { Text } from './ui/LocaleText';
import { FadeInUpView } from '../animations';
import { AnimatedButton } from '../animations/ButtonAnimations';
import { Choice, FateState, GameEvent, Personality, ResultData, Skills, Stats } from '../types';
import { Card, StatChange, TypewriterText } from './ui';
import { FateTokenDisplay, hasNegativeOutcome } from './FateTokenDisplay';
import { TraitProgressChip } from './TraitProgressChip';
import {
  buildPrimaryFeedbackMessage,
  EventOutcomeSummary,
  fateContradictsOutcome,
  getOutcomeDirection,
} from '../utils/feedbackPrioritizer';
import { isFeatureEnabled } from '../config/featureFlags';
import { isBelowCapRatio } from '../utils/gameUtils';

const STAT_KEYS = ['health', 'energy', 'intelligence', 'charisma', 'discipline', 'money', 'familyRelation'] as const;
const SKILL_KEYS = ['coding', 'music', 'sports', 'design', 'athletics', 'logic', 'reading', 'teamwork', 'art', 'writing', 'work_ethic', 'business'] as const;
const GRADE_KEYS = ['math', 'science', 'language', 'turkish', 'history', 'geography', 'art', 'music'] as const;
const PERSONALITY_KEYS: (keyof Personality)[] = ['openness', 'courage', 'empathy', 'patience', 'conformity'];
const CHOICE_TYPE_KEYS: NonNullable<Choice['choiceType']>[] = ['PASSIVE', 'CHALLENGE', 'BREAKDOWN', 'NEUTRAL'];
const FATE_OUTCOME_KEYS = ['BLESSED', 'FORTUNATE', 'NEUTRAL', 'UNLUCKY', 'CURSED'] as const;

const buildLabels = (keys: readonly string[], prefix: string, t: (key: string, params?: Record<string, string | number | boolean>, fallback?: string) => string): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const key of keys) {
    result[key] = t(`${prefix}.${key}`, undefined, key);
  }
  return result;
};

interface FeedbackOverlayProps {
  theme: any;
  metrics: any;
  insets: { top: number; bottom: number };
  t: (key: string, params?: Record<string, string | number | boolean>, fallback?: string) => string;
  lastResult: ResultData | null;
  currentEvent: GameEvent | null;
  selectedChoice: Choice | null;
  stats: Stats;
  /** Uyarı eşikleri yaşa göre stat tavanından hesaplanır (verilmezse yetişkin) */
  age?: number;
  personality: Personality;
  skills: Skills;
  fate: FateState | undefined;
  canReroll: boolean;
  buttonEnabled: boolean;
  hasCrisisRecoveryOption: boolean;
  crisisRecoveryLoading: boolean;
  undoLoading: boolean;
  canUndo: boolean;
  /** false: geri alma reklamsız (premium); "Reklam izle" metni ve onay penceresi gösterilmez. Varsayılan true. */
  undoRequiresAd?: boolean;
  onUndo: () => void | Promise<void>;
  onContinue: () => void;
  onRecoverWithAd: () => void | Promise<void>;
  onReroll: () => void;
}

export const FeedbackOverlay: React.FC<FeedbackOverlayProps> = React.memo(({
  theme,
  metrics,
  insets,
  t,
  lastResult,
  currentEvent,
  selectedChoice,
  stats,
  age = 18,
  personality,
  skills,
  fate,
  canReroll,
  buttonEnabled,
  hasCrisisRecoveryOption,
  crisisRecoveryLoading,
  undoLoading,
  canUndo,
  undoRequiresAd = true,
  onUndo,
  onContinue,
  onRecoverWithAd,
  onReroll,
}) => {
  const STAT_LABELS = useMemo(() => buildLabels(STAT_KEYS, 'labels.stats', t), [t]);
  const SKILL_LABELS = useMemo(() => buildLabels(SKILL_KEYS, 'labels.skills', t), [t]);
  const GRADE_LABELS = useMemo(() => buildLabels(GRADE_KEYS, 'labels.grades', t), [t]);
  const PERSONALITY_AXIS_LABELS = useMemo(() => buildLabels(PERSONALITY_KEYS, 'labels.personality', t), [t]) as Record<keyof Personality, string>;
  const CHOICE_TYPE_LABELS = useMemo(() => buildLabels(CHOICE_TYPE_KEYS, 'labels.choiceTypes', t), [t]) as Record<NonNullable<Choice['choiceType']>, string>;
  const FATE_OUTCOME_LABELS = useMemo(() => buildLabels(FATE_OUTCOME_KEYS, 'labels.fate', t), [t]);

  const overlayStyle = useMemo(() => ({
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.appBg,
  }), [theme.appBg]);

  const scrollContentStyle = useMemo(() => ({
    paddingTop: Math.max(insets.top + 20, 60),
    paddingBottom: Math.max(insets.bottom + 20, 40),
  }), [insets.bottom, insets.top]);

  const scrollViewStyle = useMemo(() => ({
    flex: 1 as const,
    padding: metrics.pad,
  }), [metrics.pad]);

  const buttonStyle = useMemo(() => ({
    backgroundColor: theme.surfaceBase,
    padding: metrics.pad,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: theme.border,
  }), [metrics.pad, theme.border, theme.surfaceBase]);

  const buttonTextStyle = useMemo(() => ({
    color: theme.textPrimary,
    fontSize: metrics.font,
    fontWeight: '600' as const,
    lineHeight: Math.round(metrics.font * 1.4),
  }), [metrics.font, theme.textPrimary]);

  const priorityFeedback = useMemo(() => {
    if (!lastResult) return null;
    const changes = lastResult.changes ?? {};
    const gainedTrait = lastResult.traitChanges?.find(c => c.changeType === 'GAINED');

    let primaryStatLabel: string | undefined;
    let primaryStatDelta: number | undefined;
    const changedStats = Object.entries(changes).filter(
      (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] !== 0
    );
    if (changedStats.length > 0) {
      const [topKey, topVal] = changedStats.reduce((a, b) =>
        Math.abs(a[1]) >= Math.abs(b[1]) ? a : b
      );
      primaryStatLabel = STAT_LABELS[topKey] ?? topKey;
      primaryStatDelta = topVal;
    }

    const summary: EventOutcomeSummary = {
      statChanges: changes,
      newStats: stats,
      newTraitId: gainedTrait?.traitId,
      newTraitName: gainedTrait?.traitId,
      fateOutcome: lastResult.fateRoll?.outcome,
      npcRelationChange: selectedChoice?.npcRelationChange,
      primaryStatLabel,
      primaryStatDelta,
    };
    return buildPrimaryFeedbackMessage(summary, lastResult.feedback ?? '');
  }, [lastResult, selectedChoice?.npcRelationChange, stats]);

  const outcomeDrivers = useMemo(() => {
    if (!lastResult) return [];

    const drivers: string[] = [];

    if (currentEvent?.personalityCategory) {
      const categoryKey = currentEvent.personalityCategory.toLowerCase();
      drivers.push(`${t('ui.feedbackOverlay.eventType')}${t(`ui.event.types.${categoryKey}`, undefined, categoryKey)}`);
    }

    if (currentEvent?.challengesAxis) {
      const axis = currentEvent.challengesAxis;
      const axisValue = personality[axis];
      drivers.push(`${PERSONALITY_AXIS_LABELS[axis]} (${Math.round(axisValue)}) ${t('ui.feedbackOverlay.axisInfluence')}`);
    }

    if (selectedChoice?.choiceType && selectedChoice.choiceType !== 'NEUTRAL') {
      drivers.push(`${t('ui.feedbackOverlay.choiceType')}${CHOICE_TYPE_LABELS[selectedChoice.choiceType]}`);
    }

    if (selectedChoice?.reqStats) {
      const matchedStatReqs = Object.entries(selectedChoice.reqStats)
        .filter(([, value]) => typeof value === 'number')
        .map(([key, value]) => `${STAT_LABELS[key] ?? key} ${(stats[key as keyof Stats] ?? 0)}/${value}`);

      if (matchedStatReqs.length > 0) {
        drivers.push(`${t('ui.feedbackOverlay.statRequirement')}${matchedStatReqs.slice(0, 2).join(', ')}`);
      }
    }

    if (selectedChoice?.reqSkills) {
      const matchedSkillReqs = Object.entries(selectedChoice.reqSkills)
        .filter(([, value]) => typeof value === 'number')
        .map(([key, value]) => `${SKILL_LABELS[key] ?? key} ${(skills[key as keyof Skills] ?? 0)}/${value}`);

      if (matchedSkillReqs.length > 0) {
        drivers.push(`${t('ui.feedbackOverlay.skillRequirement')}${matchedSkillReqs.slice(0, 2).join(', ')}`);
      }
    }

    if (selectedChoice?.reqPersonality?.length) {
      const reqPreview = selectedChoice.reqPersonality
        .slice(0, 2)
        .map((req) => {
          const axisLabel = PERSONALITY_AXIS_LABELS[req.axis];
          const current = personality[req.axis];
          if (req.min !== undefined) return `${axisLabel} ${Math.round(current)}/${req.min}+`;
          if (req.max !== undefined) return `${axisLabel} ${Math.round(current)}/${req.max}-`;
          return axisLabel;
        })
        .join(', ');

      if (reqPreview) {
        drivers.push(`${t('ui.feedbackOverlay.personalityRequirement')}${reqPreview}`);
      }
    }

    const fateRoll = lastResult.fateRoll;
    if (fateRoll) {
      const outcomeLabel = FATE_OUTCOME_LABELS[fateRoll.outcome] ?? fateRoll.outcome;
      // Ham zar değeri (0-1 ondalık) oyuncuya anlam taşımıyor; yalnızca sonuç etiketi gösterilir
      drivers.push(`${t('ui.feedbackOverlay.fateInfluence')}${outcomeLabel}`);
    }

    return drivers.slice(0, 4);
  }, [currentEvent?.challengesAxis, currentEvent?.personalityCategory, lastResult, personality, selectedChoice, skills, stats]);

  const [showAllStatChanges, setShowAllStatChanges] = useState(false);

  const { topStatChanges, restStatChanges } = useMemo(() => {
    const entries = (Object.entries(lastResult?.changes ?? {}) as [string, number][])
      .filter(([, v]) => v !== 0)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    return { topStatChanges: entries.slice(0, 3), restStatChanges: entries.slice(3) };
  }, [lastResult?.changes]);

  const isHealthCritical = isBelowCapRatio(stats.health, age, 'health', 0.3);
  // Disiplin uyarısı okul çağından itibaren anlamlı (bebeklikte disiplin 0'dan başlar)
  const isDisciplineLow = age >= 7 && isBelowCapRatio(stats.discipline, age, 'discipline', 0.25);
  const hasCriticalStats = isHealthCritical || isDisciplineLow;

  const rawFeedback = lastResult?.feedback || t('event.defaultFeedback');
  const wasDramatic = (currentEvent?.difficulty ?? 0) >= 4;
  const feedbackText = wasDramatic ? `${t('ui.feedbackOverlay.dramaticDecision')} ${rawFeedback}` : rawFeedback;

  // Reklam açan düğmeler: sonuç metni yazılırken ve Devam kilitliyken basılamaz (istemsiz reklam tıklaması).
  const [completedText, setCompletedText] = useState<string | null>(null);
  const handleTextComplete = useCallback(() => setCompletedText(feedbackText), [feedbackText]);
  const adButtonsReady = buttonEnabled && completedText === feedbackText;

  const confirmUndo = useCallback(() => {
    Alert.alert(
      t('ui.feedbackOverlay.undoConfirmTitle'),
      t('ui.feedbackOverlay.undoConfirmBody'),
      [
        { text: t('ui.feedbackOverlay.undoConfirmCancel'), style: 'cancel' },
        {
          text: t('ui.feedbackOverlay.undoConfirmWatch'),
          onPress: () => {
            void onUndo();
          },
        },
      ]
    );
  }, [onUndo, t]);

  // Premium'da geri alma reklamsız: onay penceresi ve "Reklam izle" metni yalnızca reklamlı yolda.
  const handleUndoPress = useCallback(() => {
    if (undoRequiresAd) {
      confirmUndo();
      return;
    }
    void onUndo();
  }, [confirmUndo, onUndo, undoRequiresAd]);
  const undoLabel = undoRequiresAd ? t('ui.feedbackOverlay.undoChoice') : t('ui.feedbackOverlay.undoChoiceFree');
  const undoLoadingLabel = undoRequiresAd ? t('ui.feedbackOverlay.undoLoading') : t('ui.feedbackOverlay.undoLoadingFree');

  return (
    <View style={overlayStyle}>
      <ScrollView
        style={scrollViewStyle}
        contentContainerStyle={scrollContentStyle}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        overScrollMode="never"
        bounces={false}
      >
        <Card style={{ marginBottom: 20, borderRadius: 16 }} padded>
          <TypewriterText
            text={feedbackText}
            speed={26}
            reserveSpace
            onComplete={handleTextComplete}
            accessibilityLabel={t('ui.feedbackOverlay.eventResultLabel')}
            style={{
              color: theme.textPrimary,
              fontSize: 17,
              fontWeight: '500',
              lineHeight: 26,
            }}
          />
        </Card>

        {/* Stat değişimleri Devam'ın üstünde: önceden düğmenin altında kaldığı için çoğu oyuncu görmüyordu */}
        {topStatChanges.length > 0 && (
          <View style={{ marginBottom: 16 }}>
            <Text style={{ color: theme.accentStat, fontSize: 11, marginBottom: 8, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' }}>
              {t('event.statChanges')}
            </Text>
            {hasCriticalStats && (
              <View style={{ marginBottom: 8, paddingVertical: 7, paddingHorizontal: 10, backgroundColor: 'rgba(239,68,68,0.10)', borderRadius: 8, borderWidth: 1, borderColor: '#ef444450' }}>
                <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>
                  {isHealthCritical
                    ? t('ui.feedbackOverlay.healthCritical', { value: Math.round(stats.health) })
                    : t('ui.feedbackOverlay.disciplineLow', { value: Math.round(stats.discipline) })}
                </Text>
              </View>
            )}
            {topStatChanges.map(([key, val]) => (
              <View key={key} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                <Text style={{ color: theme.textSecondary, fontSize: 14 }}>{STAT_LABELS[key] ?? key}</Text>
                <Text style={{ color: val > 0 ? '#22c55e' : '#ef4444', fontSize: 17, fontWeight: '800' }}>
                  {val > 0 ? '+' : ''}{Math.round(val)}
                </Text>
              </View>
            ))}
            {restStatChanges.length > 0 && (
              <View>
                <AnimatedButton
                  onPress={() => setShowAllStatChanges(v => !v)}
                  animationType="pressScale"
                  style={{ paddingVertical: 4, marginTop: 2 }}
                >
                  <Text style={{ color: theme.textSecondary, fontSize: 12, textDecorationLine: 'underline' }}>
                    {showAllStatChanges
                      ? t('ui.feedbackOverlay.hideChanges')
                      : t('ui.feedbackOverlay.showAllChanges', { count: restStatChanges.length })}
                  </Text>
                </AnimatedButton>
                {showAllStatChanges && (
                  <StatChange icon="S" changes={Object.fromEntries(restStatChanges)} labels={STAT_LABELS} />
                )}
              </View>
            )}
          </View>
        )}

        {isFeatureEnabled('FATE_TRANSPARENCY') && lastResult?.fateRoll && (() => {
          const fr = lastResult.fateRoll;
          const outcomeLabel = FATE_OUTCOME_LABELS[fr.outcome] ?? fr.outcome;
          const isGood = fr.outcome === 'BLESSED' || fr.outcome === 'FORTUNATE';
          const isBad = fr.outcome === 'UNLUCKY' || fr.outcome === 'CURSED';
          const multiplierMap: Record<string, number> = { BLESSED: 35, FORTUNATE: 15, NEUTRAL: 0, UNLUCKY: 20, CURSED: 50 };
          const pct = multiplierMap[fr.outcome] ?? 0;
          // Kötü şans kazançlı sonuçta (iyi şans kayıplı sonuçta) çıktıysa etkisi azalma olarak anlatılır
          const reductionMap: Record<string, number> = { BLESSED: 40, FORTUNATE: 15, NEUTRAL: 0, UNLUCKY: 20, CURSED: 40 };
          const contradictsOutcome = fateContradictsOutcome(fr.outcome, getOutcomeDirection(lastResult.changes));
          const desc = contradictsOutcome
            ? `${t('fate.indicator.rollPrefix')}: ${outcomeLabel}. ${t(
              isBad ? 'fate.indicator.gainsReduced' : 'fate.indicator.lossesReduced',
              { pct: String(reductionMap[fr.outcome] ?? 0) }
            )}`
            : isGood
              ? `${t('fate.indicator.rollPrefix')}: ${outcomeLabel}! ${t('fate.indicator.effectsBuffed', { pct: String(pct) })}`
              : isBad
                ? `${t('fate.indicator.rollPrefix')}: ${outcomeLabel}. ${t('fate.indicator.effectsNerfed', { pct: String(pct) })}`
                : `${t('fate.indicator.rollPrefix')}: ${outcomeLabel}`;
          const color = isGood ? '#22c55e' : isBad ? '#f97316' : '#94a3b8';
          return (
            <View style={{
              marginBottom: 12,
              paddingVertical: 8,
              paddingHorizontal: 12,
              backgroundColor: isGood ? 'rgba(34,197,94,0.08)' : isBad ? 'rgba(249,115,22,0.08)' : 'rgba(148,163,184,0.06)',
              borderRadius: 10,
              borderLeftWidth: 3,
              borderLeftColor: color,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}>
              <Text style={{ color, fontSize: 13, fontWeight: '700', flex: 1 }}>{desc}</Text>
            </View>
          );
        })()}

        {priorityFeedback?.secondary && (
          <View style={{
            marginBottom: 12,
            paddingVertical: 10,
            paddingHorizontal: 14,
            backgroundColor: hasCriticalStats || stats.energy < 10
              ? 'rgba(239, 68, 68, 0.12)'
              : theme.surfaceRaised,
            borderRadius: 10,
            borderLeftWidth: 3,
            borderLeftColor: hasCriticalStats || stats.energy < 10
              ? '#ef4444'
              : theme.accentBrand,
          }}>
            <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: '600' }}>
              {priorityFeedback.secondary}
            </Text>
          </View>
        )}

        {outcomeDrivers.length > 0 && (
          <Card style={{ marginBottom: 16, borderRadius: 14 }} padded>
            <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: '700', marginBottom: 8 }}>
              {t('ui.feedbackOverlay.whyThisOutcome')}
            </Text>
            {outcomeDrivers.map((line, index) => (
              <Text
                key={`${line}_${index}`}
                style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: index === outcomeDrivers.length - 1 ? 0 : 4 }}
              >
                - {line}
              </Text>
            ))}
          </Card>
        )}

        {(selectedChoice?.blockEventIds?.length ?? 0) > 0 && (
          <View style={{
            backgroundColor: 'rgba(251, 146, 60, 0.08)',
            borderRadius: 8,
            paddingVertical: 6,
            paddingHorizontal: 10,
            marginBottom: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
          }}>
            <Text style={{ fontSize: 12 }}>{'🔒'}</Text>
            <Text style={{
              color: '#fb923c',
              fontSize: 11,
              fontStyle: 'italic',
              flex: 1,
              lineHeight: 16,
            }}>
              {t('event.blockedPaths')}
            </Text>
          </View>
        )}

        {lastResult?.traitProgressUpdates && lastResult.traitProgressUpdates.length > 0 && (
          <View style={{ marginBottom: 16 }}>
            <TraitProgressChip
              traits={lastResult.traitProgressUpdates}
              theme={theme}
            />
          </View>
        )}

        {lastResult?.traitChanges && lastResult.traitChanges.length > 0 && (
          <Card style={{ marginBottom: 16, borderRadius: 14 }} padded>
            <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: '700', marginBottom: 8 }}>
              {t('ui.feedbackOverlay.traitChanges')}
            </Text>
            {lastResult.traitChanges.map((change, index, arr) => (
              <View key={`${change.changeType}_${change.traitId}_${index}`} style={{ marginBottom: index === arr.length - 1 ? 0 : 10 }}>
                <Text
                  style={{
                    color: change.changeType === 'GAINED' ? theme.accentSkill : theme.accentStat,
                    fontSize: 13,
                    fontWeight: '600',
                  }}
                >
                  {change.summary}
                </Text>
                {change.guidance && (
                  <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 3 }}>
                    {t('ui.feedbackOverlay.hints')} {change.guidance}
                  </Text>
                )}
              </View>
            ))}
          </Card>
        )}

        {hasCrisisRecoveryOption && (
          <AnimatedButton
            onPress={onRecoverWithAd}
            disabled={crisisRecoveryLoading || !adButtonsReady}
            animationType="pressScale"
            style={{
              ...buttonStyle,
              backgroundColor: theme.surfaceRaised,
              borderColor: '#22c55e',
              opacity: crisisRecoveryLoading || !adButtonsReady ? 0.6 : 1,
            }}
            accessibilityRole="button"
            accessibilityLabel={t('ui.feedbackOverlay.crisisRecoveryAdButton')}
            accessibilityHint={t('ui.feedbackOverlay.recoverPercentage')}
          >
            <Text style={{ ...buttonTextStyle, color: '#22c55e' }}>
              {crisisRecoveryLoading ? t('ui.feedbackOverlay.adPreparing') : t('ui.feedbackOverlay.watchAdRecover')}
            </Text>
          </AnimatedButton>
        )}

        {isFeatureEnabled('UNDO_MECHANIC') && canUndo && (
          <AnimatedButton
            onPress={handleUndoPress}
            disabled={undoLoading || !adButtonsReady}
            animationType="pressScale"
            style={{
              ...buttonStyle,
              backgroundColor: theme.surfaceRaised,
              borderColor: '#f59e0b',
              opacity: undoLoading || !adButtonsReady ? 0.6 : 1,
            }}
            accessibilityRole="button"
            accessibilityLabel={undoLabel}
          >
            <Text style={{ ...buttonTextStyle, color: '#f59e0b' }}>
              {undoLoading ? undoLoadingLabel : undoLabel}
            </Text>
          </AnimatedButton>
        )}

        <AnimatedButton
          onPress={onContinue}
          disabled={!buttonEnabled}
          animationType="pressScale"
          style={{ ...buttonStyle, opacity: buttonEnabled ? 1 : 0.7 }}
          accessibilityRole="button"
          accessibilityLabel={t('common.continue')}
          accessibilityHint={t('ui.feedbackOverlay.continueHint')}
        >
          <Text style={buttonTextStyle}>
            {buttonEnabled
              ? t('common.continue')
              : t('common.reading')}
          </Text>
        </AnimatedButton>

        {fate && fate.tokens > 0 && hasNegativeOutcome(lastResult?.changes) && (
          <FateTokenDisplay
            tokens={fate.tokens}
            fateState={fate}
            fateRoll={lastResult?.fateRoll}
            onReroll={onReroll}
            canReroll={canReroll}
            theme={theme}
            metrics={metrics}
          />
        )}

        <FadeInUpView delay={100}>
          {lastResult?.statNarrativeFeedback && lastResult.statNarrativeFeedback.length > 0 && (
            <View style={{ marginTop: 12, marginBottom: 4, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: theme.surfaceRaised, borderRadius: 10 }}>
              {lastResult.statNarrativeFeedback.map((msg, i) => (
                <Text key={i} style={{ color: theme.textSecondary, fontSize: 12, fontStyle: 'italic' }}>
                  {msg}
                </Text>
              ))}
            </View>
          )}

          {lastResult?.skillChanges && Object.keys(lastResult.skillChanges).length > 0 && (
            <View style={{ marginTop: 12 }}>
              <Text style={{ color: theme.accentSkill, fontSize: 13, marginBottom: 8, fontWeight: '700' }}>
                {t('event.skillChanges')}
              </Text>
              <StatChange
                icon="K"
                changes={lastResult.skillChanges as Record<string, number>}
                labels={SKILL_LABELS}
              />
            </View>
          )}

          {lastResult?.gradeChanges && Object.keys(lastResult.gradeChanges).length > 0 && (
            <View style={{ marginTop: 12 }}>
              <Text style={{ color: theme.accentSkill, fontSize: 13, marginBottom: 8, fontWeight: '700' }}>
                {t('event.gradeChanges')}
              </Text>
              <StatChange
                icon="N"
                changes={lastResult.gradeChanges as Record<string, number>}
                labels={GRADE_LABELS}
              />
            </View>
          )}
        </FadeInUpView>
      </ScrollView>
    </View>
  );
});

FeedbackOverlay.displayName = 'FeedbackOverlay';
