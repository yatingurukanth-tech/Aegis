import { describe, expect, it } from 'vitest';
import { APP_NAME, DEFAULT_MODES } from '@aegis/core';

describe('@aegis/web bootstrap', () => {
  it('resolves workspace core dependency', () => {
    expect(APP_NAME).toBe('aegis-swarm');
    expect(DEFAULT_MODES).toContain('demo');
    expect(DEFAULT_MODES).toContain('live');
  });
});
