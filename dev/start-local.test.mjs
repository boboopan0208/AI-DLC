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

test('service checks keep else clauses attached to their if statements', { skip: process.platform !== 'win32' }, () => {
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = `
    $path = (Resolve-Path -LiteralPath 'local.ps1').Path
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$null, [ref]$null)
    $orphan = $ast.Find({ param($node)
      $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -in @('else', 'elseif')
    }, $true)
    if ($orphan) { [Console]::Error.WriteLine($orphan.Extent.Text); exit 1 }
  `
  const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', timeout: 30_000,
  })
  assert.equal(result.status, 0, [result.error?.message, result.stderr].filter(Boolean).join('\n'))
})
