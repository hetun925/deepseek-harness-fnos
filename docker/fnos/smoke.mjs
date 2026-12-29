/** Starts a disposable CI container and checks the installed Web runtime. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const image = process.argv[2];
assert.ok(image, 'Usage: node docker/fnos/smoke.mjs IMAGE');
const name = 'fnos-smoke-' + process.pid;
const data = name + '-data';
const workspace = name + '-workspace';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000 }).trim();
const mounts = ['--volume', data + ':/data', '--volume', workspace + ':/workspace'];

try {
  docker('run', '--rm', image, 'dsh', '--version');
  docker('run', '--rm', image, 'node', '-e',
    'if (process.getuid() !== 1000) throw Error("Application did not drop root");');
  docker('run', '--detach', '--init', '--name', name,
    '--publish', '127.0.0.1::3080',
    '--security-opt', 'no-new-privileges:true',
    '--env', 'DSH_PUBLIC_URL=http://localhost:3080',
    '--env', 'DSH_TRUSTED_HOSTS=127.0.0.1,localhost',
    ...mounts, image);
  const binding = docker('port', name, '3080/tcp');
  const port = binding.slice(binding.lastIndexOf(':') + 1);
  const url = 'http://127.0.0.1:' + port + '/';
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const state = JSON.parse(docker('inspect', '--format', '{{json .State}}', name));
    assert.equal(state.Running, true, 'Server exited with ' + state.ExitCode);
    try {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
      ready = [200, 302, 303, 401].includes(response.status) && state.Health?.Status === 'healthy';
      await response.body?.cancel();
    } catch (error) {
      // The listener may not be available during server startup.
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
    }
    if (ready) break;
    await delay(1000);
  }
  assert.equal(ready, true, 'HTTP server and Docker health check did not become ready');
  docker('exec', '--user', 'node', name, 'node', '-e',
    'const fs=require("node:fs"); fs.writeFileSync("/data/.dsh/fnos-smoke", "persisted"); fs.writeFileSync("/workspace/fnos-smoke", "persisted");');
  docker('stop', '--time', '20', name);
  assert.notEqual(docker('inspect', '--format', '{{.State.ExitCode}}', name), '137', 'Server required SIGKILL');
  docker('rm', name);
  docker('run', '--rm', ...mounts, image, 'node', '-e',
    'const fs=require("node:fs"); for(const p of ["/data/.dsh/fnos-smoke", "/workspace/fnos-smoke"]) if(fs.readFileSync(p,"utf8")!=="persisted") throw Error("Lost persistent file: "+p);');
  console.log('Passed: ' + image + '; non-root runtime, Web HTTP, Docker health, shutdown and persistent files.');
} catch (error) {
  try {
    const logs = docker('logs', '--tail', '80', name);
    console.error(logs.replace(/([?&](?:token|access_token)=)[^&\s]+/g, '$1[redacted]'));
  } catch (logError) {
    // An image failure can occur before the container exists.
    console.error('Container logs unavailable: ' + logError.message.split('\n')[0]);
  }
  throw error;
} finally {
  try { docker('rm', '--force', name); } catch (removeError) {
    // The successful test already removes its container.
    if (!String(removeError.stderr).includes('No such container')) console.error('Container cleanup failed.');
  }
  try { docker('volume', 'rm', data, workspace); } catch (volumeError) {
    // A failure before docker run may leave no volumes.
    if (!String(volumeError.stderr).includes('no such volume')) console.error('Volume cleanup failed.');
  }
}
