import assert from 'node:assert/strict';
import { test } from 'node:test';

import { umamiScripts } from './umami.mjs';

const url = 'https://umami.example/script.js';

test('no URL or no website ID means no script at all', () => {
  for (const unset of [undefined, '', '   ']) {
    assert.deepEqual(umamiScripts(unset, 'abc'), []);
    assert.deepEqual(umamiScripts(url, unset), []);
    assert.deepEqual(umamiScripts(unset, unset), []);
  }
});

test('a URL and a website ID add the tracker, limited to the documentation domain', () => {
  const [script, ...rest] = umamiScripts(` ${url} `, ' abc ');
  assert.equal(rest.length, 0);
  assert.equal(script.src, url);
  assert.equal(script['data-website-id'], 'abc');
  assert.equal(script['data-domains'], 'docs.invoicerr.app');
});
