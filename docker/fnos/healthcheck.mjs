import { request } from 'node:http'
import { pathToFileURL } from 'node:url'
import { parsePort, selectBindHost } from './entrypoint.mjs'

/**
 * Check only HTTP readiness; never call a model API or exchange a login token.
 * The bound IP and exact internal port form Host, which upstream already trusts.
 * An authentication challenge is healthy; Host rejection and server errors are not.
 */
export function probeHttp(host, port, timeoutMs = 3000) {
  return new Promise(resolve => {
    const req = request({
      hostname: host, port, path: '/', method: 'GET', signal: AbortSignal.timeout(timeoutMs),
      headers: { Host: `${host}:${port}` },
    }, response => {
      const healthy = [200, 303, 401].includes(response.statusCode)
      response.destroy()
      resolve(healthy)
    })
    req.once('error', () => resolve(false))
    req.end()
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await probeHttp(selectBindHost(), parsePort(process.env.DSH_PORT)) ? 0 : 1
  } catch {
    process.exitCode = 1
  }
}
