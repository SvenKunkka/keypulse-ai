import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultConfig, validateConfig } from '../src/config.js';

describe('config safety defaults and validation', () => {
  test('new safety fields default to safe values', () => {
    const config = defaultConfig();
    assert.equal(config.writesEnabled, false, 'writes must be off by default');
    assert.equal(config.discovery.allowSerialProbe, false, 'serial probing must be off by default');
    assert.equal(config.activeTimeoutMs, 1_800_000, 'long-active states must not expire after 10 minutes');
    assert.equal(config.stateTimeoutsMs, undefined);
  });

  test('legacy configs gain the safety fields with safe defaults', () => {
    const legacy: any = {
      port: 47125,
      sessionTimeoutMs: 120000,
      activeTimeoutMs: 600000,
      transport: { kind: 'auto' },
      mappings: [],
      styles: defaultConfig().styles,
    };
    validateConfig(legacy);
    assert.equal(legacy.writesEnabled, false);
    assert.equal(legacy.discovery.allowSerialProbe, false);
  });

  test('one physical LED may only be bound by one conversation', () => {
    const config = defaultConfig();
    config.mappings = [
      { id: 'a', label: 'a', provider: 'codex', session: 's1', slot: 0, ledIndex: 5, enabled: true },
      { id: 'b', label: 'b', provider: 'claude', session: 's2', slot: 1, ledIndex: 5, enabled: true },
    ];
    assert.throws(() => validateConfig(config), /duplicate LED 5/);
  });

  test('disabled mappings are exempt from the LED uniqueness rule', () => {
    const config = defaultConfig();
    config.mappings = [
      { id: 'a', label: 'a', provider: 'codex', session: 's1', slot: 0, ledIndex: 5, enabled: true },
      { id: 'b', label: 'b', provider: 'claude', session: 's2', slot: 1, ledIndex: 5, enabled: false },
    ];
    validateConfig(config);
  });

  test('stateTimeoutsMs only accepts known states with sane ranges', () => {
    const config = defaultConfig();
    config.stateTimeoutsMs = { thinking: 3600_000 };
    validateConfig(config);
    config.stateTimeoutsMs = { bogus: 1000 };
    assert.throws(() => validateConfig(config), /unknown state bogus/);
    config.stateTimeoutsMs = { thinking: 500 };
    assert.throws(() => validateConfig(config), /thinking/);
  });

  test('discovery allowlists are normalized and validated', () => {
    const config = defaultConfig();
    config.discovery.allowedVendorIds = [' FEED ', 'feed', 'dead'];
    config.discovery.approvedDeviceIds = ['hid:abc'];
    validateConfig(config);
    assert.deepEqual(config.discovery.allowedVendorIds, ['feed', 'dead']);
    config.discovery.qmkUsagePage = 70000;
    assert.throws(() => validateConfig(config), /qmkUsagePage/);
  });
});
