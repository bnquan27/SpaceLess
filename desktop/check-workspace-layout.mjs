import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function checkLayers(source) {
  const render = source.match(/impl Render for Workspace\s*\{([\s\S]*?)\n\}/)?.[1];
  const root = render?.replaceAll(/\s/g, '').split('div().id("workspace")')[1];
  assert.ok(root, 'The workspace root must start with div().id("workspace")');
  const layer = /\.child\(div\(\)\.absolute\(\)\.inset_0\(\)\.child\((\w+)\),?\)/g;
  const layers = Array.from(root.matchAll(layer), match => match[1]);
  assert.deepEqual(layers, ['body', 'overlays'], 'Pin the workspace body and overlays with absolute().inset_0()');
  assert.doesNotMatch(root.replace(layer, ''), /\.(?:child|children|when\w*|map|p[ty]?|m[ty]?|top)(?:_\w+)?\(/,
    'Workspace components must use the overlay layer. In-flow rows and spacers move the entire screen.');
}

const source = readFileSync(new URL('./src/workspace.rs', import.meta.url), 'utf8');

test('workspace components cannot push the screen down', () => checkLayers(source));

test('reject a spacer, banner or offset even when the body is pinned', () => {
  for (const extra of ['.when(active, |d| d.child(div().h(px(72.))))', '.child(toolbar)', '.children(banner)', '.pt(px(S))']) {
    assert.throws(() => checkLayers(source.replace('.id("workspace")', '$&' + extra)), /overlay layer/);
  }
});
