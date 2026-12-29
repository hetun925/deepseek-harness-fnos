import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { buildLaunch, parsePort, selectBindHost } from './entrypoint.mjs'
import { probeHttp } from './healthcheck.mjs'

const interfaces = {
  lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  eth0: [
    { family: 'IPv6', internal: false, address: 'fe80::1' },
    { family: 'IPv4', internal: false, address: '172.18.0.2' },
  ],
}
const entrypoint = fileURLToPath(new URL('./entrypoint.mjs', import.meta.url))

test('selects an actual IPv4 address, supporting both Node family representations', () => {
  assert.equal(selectBindHost(interfaces), '172.18.0.2')
  assert.equal(selectBindHost({ eth0: [{ family: 4, internal: false, address: '10.0.0.2' }] }), '10.0.0.2')
  assert.throws(() => selectBindHost({ lo: interfaces.lo }), /non-loopback IPv4/u)
})

test('ports have a valid default and reject invalid or ambiguous values', () => {
  assert.equal(parsePort(), 3080)
  assert.equal(parsePort('65535'), 65535)
  for (const value of ['0', '-1', '65536', '3.5', '', '3080oops', ' 3080', 'Infinity']) {
    assert.throws(() => parsePort(value), /DSH_PORT/u)
  }
})

test('default Web launch persists state, inherits API configuration, and leaves token handling upstream', () => {
  const env = { DEEPSEEK_API_KEY: 'test-only-do-not-log' }
  const launch = buildLaunch([], env, interfaces)
  assert.equal(launch.command, 'dsh')
  assert.deepEqual(launch.args, ['web', '--host', '172.18.0.2', '--port', '3080', '--no-open'])
  assert.equal(launch.env.HOME, '/data')
  assert.equal(launch.env.DSH_HOME, '/data/.dsh')
  assert.equal(launch.env.DEEPSEEK_API_KEY, env.DEEPSEEK_API_KEY)
  assert.ok(!launch.args.includes(env.DEEPSEEK_API_KEY))
  assert.deepEqual(env, { DEEPSEEK_API_KEY: 'test-only-do-not-log' })
})

test('trusts comma-separated authorities and the public URL, preserving a proxy prefix', () => {
  const launch = buildLaunch([], {
    DSH_PORT: '3081', DSH_TRUSTED_HOSTS: ' nas.local,192.168.1.2,,nas.local ',
    DSH_PUBLIC_URL: 'https://nas.local:8443/dsh', HOME: '/custom', DSH_HOME: '/state',
  }, interfaces)
  assert.deepEqual(launch.args, [
    'web', '--host', '172.18.0.2', '--port', '3081', '--no-open',
    '--public-url', 'https://nas.local:8443/dsh/',
    '--trusted-host', 'nas.local', '--trusted-host', '192.168.1.2', '--trusted-host', 'nas.local:8443',
  ])
  assert.equal(launch.env.HOME, '/custom')
  assert.equal(launch.env.DSH_HOME, '/state')
})

test('rejects public URL hazards without reflecting secret values', () => {
  for (const value of ['ftp://nas.local/', 'nas.local', 'https:///ui', 'https://user:secret@nas.local/', 'https://nas.local/?token=secret', 'https://nas.local/#secret', 'https://nas.local/a b']) {
    assert.throws(() => buildLaunch([], { DSH_PUBLIC_URL: value }, interfaces), error => {
      assert.match(error.message, /DSH_PUBLIC_URL/u)
      assert.ok(!error.message.includes('secret'))
      return true
    })
  }
})

test('a public root can contain an at-sign in its path', () => {
  const launch = buildLaunch([], { DSH_PUBLIC_URL: 'https://nas.local/@user' }, interfaces)
  assert.ok(launch.args.includes('https://nas.local/@user/'))
})

test('explicit commands bypass Web configuration and preserve literal argument boundaries', () => {
  const launch = buildLaunch(['dsh', '--help', 'literal; $(no-shell)'], { DSH_PORT: 'invalid' }, {})
  assert.equal(launch.command, 'dsh')
  assert.deepEqual(launch.args, ['--help', 'literal; $(no-shell)'])
})

test('health check uses only the root route with an explicitly trusted internal Host', async () => {
  let status = 401
  const requests = []
  const server = createServer((req, res) => {
    requests.push({ path: req.url, host: req.headers.host, method: req.method })
    res.writeHead(status).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  try {
    for (const code of [200, 303, 401, 403, 404, 500, 503]) {
      status = code
      assert.equal(await probeHttp('127.0.0.1', port), [200, 303, 401].includes(code))
    }
    assert.ok(requests.every(req => req.path === '/' && req.host === `127.0.0.1:${port}` && req.method === 'GET'))
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
  assert.equal(await probeHttp('127.0.0.1', port), false)
})

test('health check bounds an unresponsive listener', async () => {
  const sockets = new Set()
  const server = createServer(() => {})
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    assert.equal(await probeHttp('127.0.0.1', server.address().port, 30), false)
  } finally {
    for (const socket of sockets) socket.destroy()
    await new Promise(resolve => server.close(resolve))
  }
})

async function collect(child) {
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', data => { stdout += data })
  child.stderr.on('data', data => { stderr += data })
  const [code, signal] = await once(child, 'close')
  return { code, signal, stdout, stderr }
}

test('actual entrypoint preserves child exit status and does not print inherited credentials', async () => {
  const child = spawn(process.execPath, [entrypoint, process.execPath, '-e', 'process.exit(17)'], {
    env: { ...process.env, DEEPSEEK_API_KEY: 'test-only-do-not-log' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const result = await collect(child)
  assert.equal(result.code, 17)
  assert.equal(result.signal, null)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
})

test('actual entrypoint reports a missing command without exposing its arguments', async () => {
  const child = spawn(process.execPath, [entrypoint, 'dsh-command-that-does-not-exist', 'test-secret-argument'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const result = await collect(child)
  assert.equal(result.code, 127)
  assert.match(result.stderr, /Unable to start/u)
  assert.ok(!result.stderr.includes('test-secret-argument'))
})

test('supervisor forwards a stop signal and waits for its real child to exit', { timeout: 10000 }, async () => {
  // IPC emits the supervisor signal portably; Windows does not deliver POSIX signals.
  const wrapper = `
    import { runContainer } from ${JSON.stringify(new URL('./entrypoint.mjs', import.meta.url).href)};
    process.on('message', () => { process.emit('SIGTERM'); process.disconnect(); });
    process.exitCode = await runContainer([process.execPath, '-e', "console.log('CHILD_READY'); setInterval(() => {}, 1000)"]);
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', wrapper], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const finished = collect(child)
  let output = ''
  child.stdout.on('data', data => {
    output += data
    if (output.includes('CHILD_READY')) child.send('stop')
  })
  try {
    const result = await finished
    assert.equal(result.code, 143)
    assert.equal(result.signal, null)
    assert.equal(result.stderr, '')
  } finally {
    if (child.exitCode === null) child.kill()
  }
})

test('a POSIX stop allows the child to finish asynchronous shutdown', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const script = `
    process.on('SIGTERM', () => setTimeout(() => { console.log('CLEANUP_COMPLETE'); process.exit(0); }, 50));
    console.log('CHILD_READY');
    setInterval(() => {}, 1000);
  `
  const child = spawn(process.execPath, [entrypoint, process.execPath, '-e', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const finished = collect(child)
  child.stdout.once('data', () => child.kill('SIGTERM'))
  try {
    const result = await finished
    assert.equal(result.code, 0)
    assert.equal(result.signal, null)
    assert.match(result.stdout, /CLEANUP_COMPLETE/u)
    assert.equal(result.stderr, '')
  } finally {
    if (child.exitCode === null) child.kill()
  }
})
