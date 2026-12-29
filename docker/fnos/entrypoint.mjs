import { spawn } from 'node:child_process'
import { constants, networkInterfaces } from 'node:os'
import { pathToFileURL } from 'node:url'

/** The upstream Web listener accepts a concrete local address, never a wildcard. */
export function selectBindHost(interfaces = networkInterfaces()) {
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if ((address.family === 'IPv4' || address.family === 4) && !address.internal) {
        return address.address
      }
    }
  }
  throw new Error('No non-loopback IPv4 interface is available for the Web listener.')
}

export function parsePort(value = '3080') {
  if (!/^\d+$/u.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('DSH_PORT must be an integer from 1 to 65535.')
  }
  return Number(value)
}

function publicRoot(value) {
  if (/[\u0000-\u0020\u007f]/u.test(value) || !/^https?:\/\/[^/\\]+/iu.test(value)) {
    throw new Error('DSH_PUBLIC_URL must be an absolute HTTP(S) root URL.')
  }
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('DSH_PUBLIC_URL must be an absolute HTTP(S) root URL.')
  }
  const [authority] = value.slice(value.indexOf('://') + 3).split(/[/\\]/u, 1)
  if (url.username || url.password || authority.includes('@') || value.includes('?') || value.includes('#')) {
    throw new Error('DSH_PUBLIC_URL must not contain credentials, a query, or a fragment.')
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

/**
 * With no arguments, start Web from the image's /workspace working directory.
 * Explicit arguments replace that command verbatim, e.g. `dsh --help`.
 * The image persists HOME=/data and DSH_HOME=/data/.dsh; explicit values win.
 * DSH_PUBLIC_URL also trusts its authority, since upstream does not do so itself.
 * Token generation, authentication, and startup URL logging remain upstream-owned.
 */
export function buildLaunch(argv = [], env = process.env, interfaces = networkInterfaces()) {
  const childEnv = { ...env, HOME: env.HOME || '/data', DSH_HOME: env.DSH_HOME || '/data/.dsh' }
  if (argv.length > 0) {
    return { command: argv[0], args: argv.slice(1), env: childEnv }
  }
  const args = ['web', '--host', selectBindHost(interfaces), '--port', String(parsePort(env.DSH_PORT)), '--no-open']
  const trustedHosts = new Set((env.DSH_TRUSTED_HOSTS || '').split(',').map(value => value.trim()).filter(Boolean))
  if (env.DSH_PUBLIC_URL) {
    const url = publicRoot(env.DSH_PUBLIC_URL)
    args.push('--public-url', url.href)
    trustedHosts.add(url.host)
  }
  for (const authority of trustedHosts) args.push('--trusted-host', authority)
  return { command: 'dsh', args, env: childEnv }
}

/** Forward stop signals and retain the supervisor until its child has closed. */
export async function runContainer(argv = process.argv.slice(2)) {
  const launch = buildLaunch(argv)
  const child = spawn(launch.command, launch.args, { env: launch.env, stdio: 'inherit' })
  const forwards = new Map()
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const forward = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal)
    }
    forwards.set(signal, forward)
    process.on(signal, forward)
  }
  let spawnError
  child.once('error', error => { spawnError = error })
  const result = await new Promise(resolve => {
    child.once('close', (code, signal) => resolve({ code, signal }))
  })
  for (const [signal, forward] of forwards) process.off(signal, forward)
  if (spawnError) {
    // The command, arguments, and inherited environment may contain credentials.
    console.error('Unable to start the container command. Check its executable and permissions.')
    return spawnError.code === 'ENOENT' ? 127 : 1
  }
  if (result.code !== null) return result.code
  if (result.signal) return 128 + (constants.signals[result.signal] || 1)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await runContainer()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
