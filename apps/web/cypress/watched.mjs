// Runs Cypress and watches that it goes on saying something:
//   node cypress/watched.mjs run --browser chrome ...
//
// About 1 run in 100 on GitHub stopped dead in the middle of a journey (24, 25 and 26
// December 2026, each on another page) and said nothing until the job's time was up. A run is
// never silent for more than 15 seconds otherwise. So after two minutes of silence this writes
// down what the browser and Cypress were doing, to cypress/artifacts/frozen.txt, ends them and
// fails. It never tries again: the file is there to find the cause with.
import { spawn } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';

const SILENT_MS = Number(process.env.JOURNEYS_SILENT_MS ?? 120_000);
const REPORT = 'cypress/artifacts/frozen.txt';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const read = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/** Every process on the machine, with the processor time it has had so far. */
function processes() {
  const all = new Map();
  for (const pid of readdirSync('/proc').filter((name) =>
    /^\d+$/u.test(name),
  )) {
    const stat = read(`/proc/${pid}/stat`);
    // The name is in brackets and may itself hold a bracket or a space.
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (rest.length < 13) continue;
    all.set(pid, {
      parent: rest[1],
      state: rest[0],
      ticks: Number(rest[11]) + Number(rest[12]),
      threads: rest[17],
      memory: /VmRSS:\s+(\d+)/u.exec(read(`/proc/${pid}/status`))?.[1] ?? '0',
      waits: read(`/proc/${pid}/wchan`),
      command: read(`/proc/${pid}/cmdline`).replaceAll('\0', ' ').trim(),
    });
  }
  return all;
}

/** Whether a page or worker of the browser still answers: it is asked for 1 + 1. */
function answers(address) {
  return new Promise((done) => {
    const socket = new WebSocket(address);
    const end = (words) => {
      clearTimeout(timer);
      socket.close();
      done(words);
    };
    const timer = setTimeout(() => end('NO ANSWER in 5 s'), 5_000);
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression: '1 + 1' },
        }),
      );
    socket.onmessage = ({ data }) => {
      const said = JSON.parse(data);
      if (said.id === 1)
        end(said.result?.result?.value === 2 ? 'answers' : data);
    };
    socket.onerror = () => end('could not be reached');
  });
}

async function whatTheyWereDoing() {
  const before = processes();
  await wait(5_000);
  const after = processes();
  const lines = [`Written ${new Date().toISOString()}`, '', '== Memory'];
  lines.push(
    ...read('/proc/meminfo').split('\n').slice(0, 3),
    read('/proc/loadavg').trim(),
  );
  const shared = statfsSync('/dev/shm');
  const mb = (blocks) => Math.round((blocks * shared.bsize) / 1024 ** 2);
  lines.push(`/dev/shm: ${mb(shared.bavail)} MB free of ${mb(shared.blocks)}`);

  lines.push(
    '',
    '== Processes: state, processor time in the last 5 s, memory, threads, what it waits for',
  );
  for (const [pid, one] of after) {
    if (!/cypress|chrome|ffmpeg|vite|xvfb/iu.test(one.command)) continue;
    const used = (one.ticks - (before.get(pid)?.ticks ?? one.ticks)) * 10;
    const kind = /--type=\S+/u.exec(one.command)?.[0] ?? '';
    lines.push(
      `${pid} (of ${one.parent}) ${one.state} ${used} ms ${Math.round(Number(one.memory) / 1024)} MB ${one.threads} ${one.waits} | ${kind} ${one.command.slice(0, 110)}`,
    );
  }

  lines.push('', '== The browser');
  const port = [...after.values()]
    .map((one) => /--remote-debugging-port=(\d+)/u.exec(one.command)?.[1])
    .find(Boolean);
  try {
    const ask = async (path) =>
      (
        await fetch(`http://127.0.0.1:${port}/json/${path}`, {
          signal: AbortSignal.timeout(5_000),
        })
      ).json();
    lines.push(`${(await ask('version')).Browser} answers on port ${port}`);
    for (const one of await ask('list'))
      lines.push(
        `${await answers(one.webSocketDebuggerUrl)}: ${one.type} ${one.url.slice(0, 140)}`,
      );
  } catch (error) {
    lines.push(`It did not answer on port ${port}: ${error}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Ends Cypress and all that it started, also what has made a group of its own. */
function endAll() {
  const all = processes();
  const ours = new Set([String(cypress.pid)]);
  for (let found = 0; found !== ours.size;) {
    found = ours.size;
    for (const [pid, one] of all) if (ours.has(one.parent)) ours.add(pid);
  }
  for (const pid of ours)
    try {
      process.kill(Number(pid), 'SIGKILL');
    } catch {
      // It has ended by itself.
    }
}

const cypress = spawn('cypress', process.argv.slice(2), {
  stdio: ['ignore', 'pipe', 'inherit'],
});
let heard = Date.now();
cypress.stdout.on('data', (words) => {
  heard = Date.now();
  process.stdout.write(words);
});
cypress.on('error', (error) => {
  console.error(error);
  process.exit(1);
});
cypress.on('close', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    endAll();
    process.exit(1);
  });

while (Date.now() - heard < SILENT_MS) await wait(1_000);
cypress.removeAllListeners('close');
const found = await whatTheyWereDoing();
mkdirSync('cypress/artifacts', { recursive: true });
writeFileSync(REPORT, found);
console.error(
  `\nThe journeys FROZE: nothing was said for ${SILENT_MS / 1000} s. This is not a journey that failed. What they were doing (also in ${REPORT}):\n\n${found}`,
);
endAll();
process.exit(1);
