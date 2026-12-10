import { describe, expect, it } from 'vitest';
import { APP_NAME, AppModeSchema, DEFAULT_MODES } from '../src/index.js';

describe('@aegis/core bootstrap', () => {
  it('exposes project constants and mode schema', () => {
    expect(APP_NAME).toBe('aegis-swarm');
    expect(DEFAULT_MODES).toEqual(['demo', 'live']);
    expect(AppModeSchema.parse('demo')).toBe('demo');
    expect(AppModeSchema.parse('live')).toBe('live');
  });
});
