#!/usr/bin/env node
// Cross-platform runner for the diorama pipeline: `npm run terrain -- pulag --draco`
// Finds a real Python 3 (Windows `py` launcher, python3, python), skipping the
// Microsoft Store alias that only prints "Python was not found".
import { spawnSync } from 'node:child_process'

const candidates = [
  ['py', ['-3']],
  ['python3', []],
  ['python', []],
]

function findPython() {
  for (const [cmd, pre] of candidates) {
    const r = spawnSync(cmd, [...pre, '--version'], { encoding: 'utf8' })
    if (r.status === 0 && /^Python 3\.(\d+)/.test(`${r.stdout}${r.stderr}`.trim())) return [cmd, pre]
  }
  return null
}

const py = findPython()
if (!py) {
  console.error(
    [
      'Python 3.10+ not found.',
      '  Windows: winget install -e --id Python.Python.3.12   (or python.org, tick "Add python.exe to PATH")',
      '  macOS:   brew install python',
      'Then: pip install -r pipeline/requirements.txt',
    ].join('\n'),
  )
  process.exit(1)
}

const [cmd, pre] = py
const r = spawnSync(cmd, [...pre, 'pipeline/run.py', ...process.argv.slice(2)], { stdio: 'inherit' })
process.exit(r.status ?? 1)
