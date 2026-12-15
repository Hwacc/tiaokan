import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../../src/storage/settings';
import type { ClauseClass } from '../../src/core/types';
import { createMockArea } from './mockArea';

describe('settings', () => {
  it('returns defaults when storage is empty', async () => {
    const loaded = await loadSettings(createMockArea());
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(loaded).not.toBe(DEFAULT_SETTINGS);
    loaded.focus.push('data_sharing');
    loaded.apiKey = 'mutated';
    expect(DEFAULT_SETTINGS).toEqual({
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: '',
      focus: [],
      autoPill: true,
    });
  });

  it('keeps the other fields when saving a partial patch', async () => {
    const area = createMockArea();
    expect(await saveSettings({ apiKey: 'sk-test', autoPill: false }, area)).toEqual({
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-test',
      autoPill: false,
    });

    const again = await saveSettings({ model: 'deepseek-reasoner' }, area);
    expect(again).toEqual({
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-test',
      autoPill: false,
      model: 'deepseek-reasoner',
    });
    expect(await loadSettings(area)).toEqual(again);
  });

  it('fills missing stored fields from defaults and drops unknown focus values', async () => {
    const area = createMockArea({
      settings: {
        model: 'deepseek-reasoner',
        focus: ['cross_border', 'not-a-class', 'ai_training'],
      },
    });
    expect(await loadSettings(area)).toEqual({
      ...DEFAULT_SETTINGS,
      model: 'deepseek-reasoner',
      focus: ['cross_border', 'ai_training'],
    });

    const saved = await saveSettings(
      { focus: ['data_sharing', 'made-up', 'content_license'] as ClauseClass[] },
      area,
    );
    expect(saved.focus).toEqual(['data_sharing', 'content_license']);
    expect(saved.model).toBe('deepseek-reasoner');
  });
});
