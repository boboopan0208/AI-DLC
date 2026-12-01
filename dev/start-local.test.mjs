import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

test('the Windows launcher reports service status without pwsh on PATH', { skip: process.platform !== 'win32' }, () => {
  const systemDirectory = join(process.env.SystemRoot, 'System32')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'))
  env.Path = systemDirectory
  const options = {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    encoding: 'utf8',
    env,
    timeout: 120_000,
  }
  const lookup = spawnSync(join(systemDirectory, 'where.exe'), ['pwsh.exe'], options)
  assert.equal(lookup.status, 1, 'The launcher test must run with pwsh.exe off PATH.')
  const result = spawnSync(join(systemDirectory, 'cmd.exe'), ['/d', '/c', 'start-local.cmd', 'Status'], options)
  assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'))
  for (const service of ['database', 'cache', 'api', 'web', 'gateway', 'renderer']) {
    assert.match(result.stdout, new RegExp(`^${service}\\s+\\d+\\s+(True|False)`, 'mi'))
  }
})
