import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reconcile, workflow } from './github-pr.mjs'

const text = '## Inbox\r\n1. [ ] Task one\r\n2. [ ] Task two\r\n'
const record = { number: 40, head: 'noodle/task-1', base: 'main', title: 'Task one' }
const repo = { full_name: 'bnquan27/SpaceLess' }
const pr = {
  number: 40, state: 'closed', merged: true, merged_at: '2026-12-28T10:00:00Z',
  head: { ref: record.head, repo }, base: { ref: record.base, repo },
  html_url: 'https://github.com/bnquan27/SpaceLess/pull/40'
}

test('only a verified merge changes the matching checkbox, preserving line endings', () => {
  const after = reconcile(text, '1', record, pr)
  assert.equal(after, text.replace('1. [ ]', '1. [x]'))
  assert.equal(reconcile(after, '1', record, pr), after)
  for (const change of [{state:'open'}, {merged:false}, {merged_at:null}]) {
    assert.equal(reconcile(text, '1', record, {...pr, ...change}), null)
  }
})

test('mismatched PR, repository, branches, changed or duplicate tasks fail closed', () => {
  for (const change of [{number:41}, {head:{ref:'other',repo}}, {base:{ref:'other',repo}}, {head:{...pr.head,repo:{full_name:'fork/SpaceLess'}}}]) {
    assert.throws(() => reconcile(text, '1', record, {...pr, ...change}))
  }
  assert.throws(() => reconcile(text.replace('one','three'), '1', record, pr))
  assert.throws(() => reconcile(text+text, '1', record, pr))
})

test('publishing pushes one feature branch and waits for a verified GitHub merge', () => {
  const dir = mkdtempSync(join(tmpdir(), 'noodle-pr-'))
  const file = join(dir, 'todos.md')
  process.env.NOODLE_TODOS_FILE = file
  process.env.NOODLE_PR_DIR = join(dir, 'prs')
  writeFileSync(file, text)
  const calls = []
  let checks = ''
  let current = {...pr, state:'open', merged:false, merged_at:null}
  const mock = (exe,args) => {
    calls.push([exe,...args])
    if (exe === 'git') return {
      remote:'https://github.com/bnquan27/SpaceLess.git',status:'','rev-parse':'abc',
      'merge-base':'base',diff:args[1] === '--check' ? '' : 'file',log:checks,'ls-remote':'',push:''
    }[args[0]]
    if (args[0] === 'api') return JSON.stringify(current)
    return args[1] === 'list' ? '[]' : pr.html_url
  }
  const call = (action, run=mock) => workflow(action,'1',dir,null,null,run)
  assert.throws(() => call('submit'), /Noodle-Checks/)
  checks = 'node --test passed'
  assert.equal(call('submit'), pr.html_url)
  assert.throws(() => call('submit'), /Already linked/)
  assert.deepEqual(calls.filter(c=>c[1]==='push'), [['git','push','origin','abc:refs/heads/noodle/task-1']])
  assert.equal(calls.filter(c=>c[2]==='create').length, 1)
  assert.throws(() => call('done'), /not merged/)
  assert.throws(() => call('done',()=>{throw Error('offline')}), /offline/)
  current.state = 'closed'
  assert.equal(call('sync'), '')
  assert.equal(readFileSync(file,'utf8'),text)
  current = pr
  assert.equal(call('sync'), '1')
  assert.equal(readFileSync(file,'utf8'),text.replace('1. [ ]','1. [x]'))
})
