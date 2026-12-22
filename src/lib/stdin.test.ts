import test from 'ava'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// `faable auth webhooks create --json | … | faable deploy secrets set -f -`
// failed with EAGAIN: the CLI touches `process.stdin` early (the TTY check),
// which makes fd 0 non-blocking, and `readFileSync(0)` on a pipe that has not
// been written yet throws instead of waiting. The writer here is late on
// purpose, and the reader touches stdin first, like the CLI does.
//
// Late means after the child says `ready` on stderr, right before it reads: a
// fixed delay from the spawn lost the race whenever tsx took longer than it
// to start (a loaded machine), and the "bug" test then read the data.
const here = path.dirname(fileURLToPath(import.meta.url))

const readWithLateWriter = (script: string) =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '-e', script], {
      cwd: path.resolve(here, '..', '..'),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let out = ''
    let err = ''
    let writing = false
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => {
      err += d
      if (writing || !err.includes('ready\n')) return
      writing = true
      setTimeout(() => child.stdin.end('A=1\n'), 200)
    })
    child.on('error', reject)
    child.on('close', () => resolve(out.trim()))
  })

const READY = "process.stdin.isTTY; process.stderr.write('ready\\n'); "

test('read_stdin waits for a late writer on a non-blocking pipe', async t => {
  const out = await readWithLateWriter(
    READY +
      "import('./src/lib/stdin.ts').then(m => m.read_stdin()).then(s => console.log(JSON.stringify(s)))"
  )
  t.is(out, JSON.stringify('A=1\n'))
})

test('the synchronous read it replaces fails in the same setup (the bug)', async t => {
  const out = await readWithLateWriter(
    READY +
      "try { console.log(require('fs').readFileSync(0, 'utf8')) } catch (e) { console.log(e.code) }"
  )
  t.is(out, 'EAGAIN')
})
