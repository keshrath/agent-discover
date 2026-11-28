// =============================================================================
// agent-discover — LogService kind support
// =============================================================================

import { describe, it, expect } from 'vitest';
import { LogService } from '../src/domain/log.js';

describe('LogService kind', () => {
  it('defaults to call kind', () => {
    const svc = new LogService();
    svc.push('srv', 'tool', 'ok', 1, true);
    expect(svc.list()[0].kind).toBe('call');
  });

  it('records notification kind', () => {
    const svc = new LogService();
    svc.pushNotification('srv', 'notifications/message', { text: 'hi' });
    const entry = svc.list()[0];
    expect(entry.kind).toBe('notification');
    expect(entry.tool).toBe('notifications/message');
  });

  it('records progress kind with token/progress', () => {
    const svc = new LogService();
    svc.pushProgress('srv', 'tok-1', 50, 100, 'halfway');
    const entry = svc.list()[0];
    expect(entry.kind).toBe('progress');
    expect(JSON.parse(entry.response)).toMatchObject({ token: 'tok-1', progress: 50 });
  });

  it('filters list and count by kind and server', () => {
    const svc = new LogService();
    svc.push('s', 't', 'r', 1, true);
    svc.pushNotification('s', 'n/m', {});
    svc.pushProgress('s', 1, 10, undefined, undefined);
    svc.push('other', 't', 'r', 1, false);
    expect(svc.list(100, 0, { kind: 'call' })).toHaveLength(2);
    expect(svc.list(100, 0, { kind: 'notification' })).toHaveLength(1);
    expect(svc.list(100, 0, { kind: 'progress' })).toHaveLength(1);
    expect(svc.list(100, 0, { kind: 'call', server: 'other' })).toMatchObject([
      { server: 'other', success: false },
    ]);
    expect(svc.count({ kind: 'notification' })).toBe(1);
    expect(svc.count({ server: 's' })).toBe(3);
    expect(svc.count()).toBe(4);
  });
});
