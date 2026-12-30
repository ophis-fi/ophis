#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');

// Bound the crafted whitespace fixture even if a future regression hangs.
if (process.argv[2] !== '--worker') {
  const workspaces = process.argv.slice(2);
  assert(workspaces.length, 'Pass installed workspace directories');
  for (const workspace of workspaces) {
    const result = spawnSync(process.execPath, [__filename, '--worker', workspace], {
      encoding: 'utf8',
      timeout: 15_000,
    });
    process.stdout.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    assert.equal(result.status, 0, result.error?.message || 'dependency regression failed');
  }
} else {
  check(resolve(process.argv[3])).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

async function check(root) {
  const store = join(root, 'node_modules/.pnpm');
  const consumers = readdirSync(store).filter((entry) => entry.startsWith('html-webpack-plugin@'));
  assert(consumers.length, 'Expected installed HTML webpack plugin');
  for (const consumer of consumers) {
    const load = createRequire(join(store, consumer, 'node_modules/html-webpack-plugin/index.js'));
    assert.equal(load('html-minifier-terser/package.json').name, '@ophis/html-minifier-compat');
    const upstream = createRequire(load.resolve('html-minifier-terser'))('html-minifier/package.json');
    assert.equal(upstream.version, '5.6.4');
    const { minify } = load('html-minifier-terser');
    const result = await minify('<!DOCTYPE html><html><head><title>Test</title></head><body><!-- comment --><p>Hello   world</p></body></html>', {
      collapseWhitespace: true, removeComments: true, useShortDoctype: true,
    });
    assert.match(result, /<p>Hello world<\/p>/);
    assert(!result.includes('<!-- comment -->'));
    const escaped = await minify('<p title="&lt;%= x %&gt;">safe</p>', { decodeEntities: true });
    assert(!escaped.includes('<%='), 'Template delimiters must remain escaped');
    const srcset = await minify('<img srcset="a' + ' '.repeat(65536) + 'b">');
    assert.match(srcset, /<img\b/);
  }
  if (root.endsWith('/docs-ophis')) {
    const bundlers = readdirSync(store).filter((entry) => entry.startsWith('@docusaurus+bundler@'));
    assert(bundlers.length, 'Expected installed Docusaurus bundler');
    for (const bundler of bundlers) {
      const file = join(store, bundler, 'node_modules/@docusaurus/bundler/lib/minifyHtml.js');
      const load = createRequire(file);
      assert.equal(load('html-minifier-terser/package.json').name, '@ophis/html-minifier-compat');
      const minifier = await load(file).getHtmlMinifier({ type: 'terser' });
      const { code } = await minifier.minify('<!DOCTYPE html><html><head><title>Test</title></head><body><p>one<!-- -->two</p></body></html>');
      assert(code.includes('one<!-- -->two'), 'React hydration separator must remain intact');
    }
  }
  assert(!readdirSync(store).some((entry) => /^html-minifier-terser@\d/.test(entry)), 'Vulnerable package still installed');
  if (root.endsWith('/frontend')) {
    const load = createRequire(join(store, 'node_modules/_security.cjs'));
    assert.equal(load('tar/package.json').version, '8.1.5');
    assert(!readdirSync(store).some((entry) => entry.startsWith('tar@8.0.4')), 'Vulnerable tar still installed');
  }
  console.log('PASS ' + root + ': maintained minifier, build compatibility and security regressions');
}
