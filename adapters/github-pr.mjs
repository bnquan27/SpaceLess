import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = 'bnquan27/SpaceLess'
const read = file => readFileSync(file, 'utf8')
const run = (cmd, args, cwd) => execFileSync(cmd, args, {
  cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe']
}).trim()

export function matches(pr, record) {
  return pr.number === record.number && pr.base.repo.full_name === repo &&
    pr.head.repo?.full_name === repo && pr.head.ref === record.head && pr.base.ref === record.base
}

function task(text, id) {
  if (!/^\d+$/.test(id)) throw Error('Invalid task ID')
  const rows = [...text.matchAll(new RegExp('^' + id + '\\. \\[([ xX])\\] (.+)$', 'gm'))]
  if (rows.length !== 1) throw Error('Missing or duplicate task ' + id)
  return rows[0]
}

export function reconcile(text, id, record, pr) {
  const row = task(text, id)
  if (row[2] !== record.title || !matches(pr, record)) throw Error('Task or PR mismatch for ' + id)
  if (pr.merged !== true || !pr.merged_at || pr.state !== 'closed') return null
  return text.replace(new RegExp('^' + id + '\\. \\[ \\]', 'm'), id + '. [x]')
}

export function workflow(action, id, arg, head, base, command = run) {
  const file = process.env.NOODLE_TODOS_FILE
  const dir = process.env.NOODLE_PR_DIR
  mkdirSync(dir, { recursive: true })
  const github = (...args) => command('gh', args)
  const get = n => JSON.parse(github('api', 'repos/' + repo + '/pulls/' + n))
  const recordPath = key => join(dir, key + '.json')
  const records = readdirSync(dir).filter(f => /^\d+\.json$/.test(f))
  if (action === 'sync' || action === 'done') {
    const merged = []
    for (const entry of records) {
      const key = entry.slice(0, -5)
      if (action === 'done' && key !== id) continue
      try {
        const record = JSON.parse(read(join(dir, entry)))
        const pr = get(record.number)
        const before = read(file)
        const after = reconcile(before, key, record, pr)
        if (after === null) {
          if (action === 'done') throw Error('PR is not merged')
          console.error('Task %s PR #%s %s', key, record.number, pr.state)
          continue
        }
        if (after !== before) {
          const temp = file + '.' + process.pid + '.tmp'
          writeFileSync(temp, after, { flag: 'wx' })
          if (read(file) !== before) throw Error('Backlog changed during sync')
          renameSync(temp, file)
        }
        merged.push(key)
      } catch (err) {
        if (action === 'done') throw err
        console.error('Task %s sync failed: %s', key, err.message)
      }
    }
    if (action === 'done' && !merged.includes(id)) throw Error('No verified merged PR for ' + id)
    return merged.join('\n')
  }
  const row = task(read(file), id)
  if (row[1] !== ' ') throw Error('Already checked')
  const title = row[2]
  const save = (number, branch, target) => {
    const record = { number, head: branch, base: target, title }
    const pr = get(number)
    if (!matches(pr, record)) throw Error('Wrong GitHub PR')
    if (records.some(f => JSON.parse(read(join(dir, f))).number === number)) throw Error('PR already linked')
    writeFileSync(recordPath(id), JSON.stringify(record) + '\n', { flag: 'wx' })
    return pr.html_url
  }
  if (action === 'link' && /^\d+$/.test(arg)) return save(Number(arg), head, base)
  if (action !== 'submit') throw Error('Unknown action')
  if (records.includes(id + '.json')) throw Error('Already linked')
  const git = (...args) => command('git', args, arg)
  const url = 'https://github.com/' + repo + '.git'
  if (git('remote', 'get-url', '--push', 'origin') !== url || git('status', '--porcelain')) throw Error('Unexpected remote or dirty worktree')
  const branch = 'noodle/task-' + id
  const sha = git('rev-parse', 'HEAD')
  const upstream = git('merge-base', 'origin/main', 'HEAD')
  if (sha === upstream || !git('diff', '--name-only', upstream, sha)) throw Error('No changes')
  git('diff', '--check', upstream, sha)
  const checks = git('log', '-1', '--format=%(trailers:key=Noodle-Checks,valueonly)')
  if (!checks) throw Error('Missing Noodle-Checks trailer')
  const existing = git('ls-remote', 'origin', 'refs/heads/' + branch)
  if (existing && existing.split(/\s/)[0] !== sha) throw Error('Remote branch already exists with different changes')
  if (!existing) git('push', 'origin', sha + ':refs/heads/' + branch)
  const prs = JSON.parse(github('pr', 'list', '--repo', repo, '--head', branch, '--base', 'main', '--state', 'all', '--json', 'number'))
  if (prs.length > 1) throw Error('Ambiguous PR history')
  const number = prs[0]?.number ?? Number(github('pr', 'create', '--repo', repo, '--base', 'main', '--head', branch,
    '--title', 'Noodle ' + id + ' - ' + title.slice(0, 160), '--body', 'Task ' + id + '\n\nChecks reported by the worker\n\n' + checks + '\n\nPlease review the diff and CI before merging.').split('/').at(-1))
  return save(number, branch, 'main')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(workflow(...process.argv.slice(2)))
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
