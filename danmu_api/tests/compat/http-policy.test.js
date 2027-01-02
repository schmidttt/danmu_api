import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createRequestScope, requestLogUrl } from '../../compat/http-policy.js';
import { requestBudgetContext } from '../../utils/request-budget-util.js';
import { Globals } from '../../configs/globals.js';
import { httpPost } from '../../utils/http-util.js';
import { withMockFetch } from '../helpers/context.js';

test('timeouts, caller cancellation and search budgets release listeners on cleanup', async () => {
  for (const reason of ['budget', 'caller', 'timeout']) {
    const budget = new AbortController();
    const caller = new AbortController();
    const scope = requestBudgetContext.run(budget, () => createRequestScope({ signal: caller.signal }, 15));
    if (reason === 'caller') caller.abort();
    if (reason === 'budget') budget.abort();
    if (reason === 'timeout') await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(scope.controller.signal.aborted, true);
    scope.dispose();
    for (const source of [budget, caller]) assert.equal(getEventListeners(source.signal, 'abort').length, 0);
  }
});

test('signed and credential-bearing POSTs never leak URLs, server errors or transport details', async () => {
  Globals.init({ LOG_LEVEL: 'info' });
  const url = 'https://example.com/private-endpoint?key=query-secret';
  assert.equal(requestLogUrl(url, { redactUrl: true }), 'https://example.com/private-endpoint?[redacted]');
  for (const sensitive of [false, true]) {
    for (const network of [false, true]) {
      Globals.logBuffer = [];
      await withMockFetch(async () => {
        if (network) throw Error('network-secret ' + url);
        return new Response('server-secret', { status: 403 });
      }, async () => {
        await assert.rejects(httpPost(url, '', { sensitive, redactUrl: true }), err => {
          assert.equal(err.message, network ? '请求失败，请检查服务地址和网络' : 'HTTP 403');
          return true;
        });
      });
      const logs = JSON.stringify(Globals.logBuffer);
      assert.doesNotMatch(logs, /query-secret|network-secret|server-secret/);
      if (sensitive) assert.doesNotMatch(logs, /private-endpoint/);
    }
  }
});
