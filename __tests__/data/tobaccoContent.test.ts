import { EVENTS } from '../../src/data/events';
import { enEventTranslations } from '../../src/i18n/events/en';

/**
 * Content rating (IARC) and Google Play tobacco policy: the player character (12–17)
 * must not be able to choose to smoke. The peer-pressure scene stays, but only with
 * ways to say no or walk away (decision 2026-11-29).
 */
describe('tobacco offer event', () => {
  const event = EVENTS.find((e) => e.id === 'tr_sigara_teklifi');

  it('still exists as a peer-pressure scene', () => {
    expect(event).toBeDefined();
  });

  it('offers no choice to try a cigarette', () => {
    const ids = (event?.choices ?? []).map((c) => (typeof c === 'function' ? undefined : c.id));
    expect(ids).toEqual(['sigara_refuse_brave', 'sigara_refuse_easy', 'sigara_excuse']);
  });

  it('has no English text left for the removed choice', () => {
    const en = enEventTranslations.tr_sigara_teklifi as { choices?: Record<string, unknown> } | undefined;
    expect(en?.choices?.sigara_try).toBeUndefined();
  });
});
