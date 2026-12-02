import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { prototypeHtml } from './prototype.mjs'

const execute = promisify(execFile)

function browser() {
  const paths = ['/usr/bin/chromium', '/usr/bin/google-chrome']
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean)) {
    paths.push(join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    paths.push(join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  }
  return process.env.DLC_RENDER_CHROMIUM || paths.find(path => existsSync(path))
}

export async function capturePrototype(input) {
  if (!input.screens?.some(page => page.key === input.screen)) throw new Error('Unknown prototype screen')
  const executable = browser()
  if (!executable) throw new Error('No local Chromium executable')
  const directory = await mkdtemp(join(tmpdir(), 'dlc-prototype-'))
  try {
    const html = join(directory, 'page.html')
    const png = join(directory, 'page.png')
    await writeFile(html, await prototypeHtml(input))
    await execute(executable, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server', '--window-size=1280,720',
      '--virtual-time-budget=1000', '--force-device-scale-factor=1', `--user-data-dir=${join(directory, 'profile')}`, `--screenshot=${png}`,
      ...(process.env.DLC_RENDER_CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
      `${pathToFileURL(html).href}#${encodeURIComponent(input.screen)}`], { timeout: 18000, windowsHide: true })
    return await readFile(png)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  }
}
