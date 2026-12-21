import assert from 'node:assert/strict';
import { test } from 'node:test';

import { umamiScripts } from './umami.mjs';

test('no website ID means no script at all', () => {
  for (const unset of [undefined, '', '   ']) assert.deepEqual(umamiScripts(unset), []);
});

test('a website ID adds the tracker, limited to the documentation domain', () => {
  const [script, ...rest] = umamiScripts(' abc ');
  assert.equal(rest.length, 0);
  assert.equal(script['data-website-id'], 'abc');
  assert.equal(script['data-domains'], 'docs.invoicerr.app');
});
