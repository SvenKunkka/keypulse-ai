import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RateLimiter, safeRequest } from '../src/server.js';

describe('control server request safety', () => {
  test('accepts local Host headers with or without port', () => {
    assert.equal(safeRequest({ host: `127.0.0.1:47125` }, 47125), true);
    assert.equal(safeRequest({ host: `localhost:47125` }, 47125), true);
    assert.equal(safeRequest({ host: `[::1]:47125` }, 47125), true);
    assert.equal(safeRequest({ host: 'localhost' }, 47125), true);
  });

  test('rejects foreign Host headers (DNS rebinding) even on the right port', () => {
    assert.equal(safeRequest({ host: `evil.example:47125` }, 47125), false);
    assert.equal(safeRequest({ host: `127.0.0.1:47126` }, 47125), false);
    assert.equal(safeRequest({ host: '' }, 47125), false);
  });

  test('rejects cross-site browser Origins while allowing local ones', () => {
    assert.equal(safeRequest({ host: `127.0.0.1:47125`, origin: `http://127.0.0.1:47125` }, 47125), true);
    assert.equal(safeRequest({ host: `127.0.0.1:47125`, origin: `http://localhost:47125` }, 47125), true);
    assert.equal(safeRequest({ host: `127.0.0.1:47125`, origin: 'https://evil.example' }, 47125), false);
    assert.equal(safeRequest({ host: `127.0.0.1:47125`, origin: `http://127.0.0.1:9999` }, 47125), false);
  });

  test('non-browser clients without Origin are accepted by Host alone', () => {
    assert.equal(safeRequest({ host: `127.0.0.1:47125` }, 47125), true);
  });

  test('rate limiter enforces the window and recovers', async () => {
    const limiter = new RateLimiter(3, 50);
    assert.equal(limiter.allow(), true);
    assert.equal(limiter.allow(), true);
    assert.equal(limiter.allow(), true);
    assert.equal(limiter.allow(), false, 'fourth hit inside the window is denied');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(limiter.allow(), true, 'window expiry frees capacity');
  });
});
