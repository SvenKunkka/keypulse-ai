import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { conversationChoices, resolveConversationUrl } from '../src/conversations.js';

describe('conversation selection',()=>{
  test('recognizes a pasted Claude conversation link without manual IDs',()=>{
    const choice=resolveConversationUrl('https://claude.ai/chat/abc-123?utm_source=test');
    assert.equal(choice.softwareId,'claude');assert.equal(choice.sessionId,'abc-123');assert.equal(choice.observed,false);
  });
  test('recognizes a Codex task link before the general ChatGPT rule',()=>{
    const choice=resolveConversationUrl('https://chatgpt.com/codex/tasks/task-42');
    assert.equal(choice.softwareId,'codex');assert.equal(choice.sessionId,'task-42');
  });
  test('matches a pasted link to an already observed live conversation',()=>{
    const observed=conversationChoices([{eventId:'e',providerId:'claude',softwareId:'claude',sessionId:'abc-123',state:'thinking',title:'Refactor API',conversationUrl:'https://claude.ai/chat/abc-123',timestamp:10}]);
    const choice=resolveConversationUrl('https://claude.ai/chat/abc-123',observed);
    assert.equal(choice.observed,true);assert.equal(choice.title,'Refactor API');assert.equal(choice.state,'thinking');
  });
  test('rejects unsupported links instead of creating an unverified free-text binding',()=>{
    assert.throws(()=>resolveConversationUrl('https://example.com/chat/123'),/暂不识别/);
  });
});
