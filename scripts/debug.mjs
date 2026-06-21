#!/usr/bin/env node
// Connect to docvi's Electron renderer via CDP (port 9222), capture console + screenshot.
// Usage: node scripts/debug.mjs [waitMs]
import CDP from 'chrome-remote-interface';
import { writeFileSync } from 'node:fs';

const WAIT_MS = Number(process.argv[2] ?? 6000);
const PORT = 9222;

async function pickDocviTarget() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const targets = await CDP.List({ port: PORT });
      const docvi = targets.find(
        (t) => t.type === 'page' && (t.url.startsWith('http://localhost:51') || t.title === 'docvi')
      );
      if (docvi) return docvi;
    } catch (e) {
      if (attempt === 0) console.log(`waiting for CDP on :${PORT}…`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No docvi target found on port ${PORT}. Is the dev server running?`);
}

const target = await pickDocviTarget();
console.log(`[target] ${target.title} @ ${target.url}`);

const client = await CDP({ target });
const { Runtime, Page, Network, Console } = client;

await Promise.all([Runtime.enable(), Page.enable(), Network.enable(), Console.enable()]);

Runtime.consoleAPICalled((evt) => {
  const args = evt.args
    .map((a) => (a.value !== undefined ? JSON.stringify(a.value) : a.description ?? a.unserializableValue ?? '?'))
    .join(' ');
  console.log(`[console.${evt.type}] ${args}`);
});

Runtime.exceptionThrown((evt) => {
  const ed = evt.exceptionDetails;
  console.log(`[uncaught] ${ed.text}`);
  if (ed.exception?.description) console.log(ed.exception.description);
});

const networkEvents = [];
Network.requestWillBeSent((evt) => {
  if (evt.request.url.startsWith('http')) {
    networkEvents.push({ url: evt.request.url, method: evt.request.method });
  }
});
Network.responseReceived((evt) => {
  if (evt.response.url.startsWith('http')) {
    networkEvents.push({ url: evt.response.url, status: evt.response.status });
  }
});

console.log(`[wait] ${WAIT_MS}ms for activity…`);
await new Promise((r) => setTimeout(r, WAIT_MS));

// Inspect renderer state.
const probes = {
  hasDocvi: 'typeof window.docvi',
  bodyText: 'document.body.innerText.slice(0, 800)',
  title: 'document.title',
  rootChildren: 'document.getElementById("root")?.children.length ?? -1',
  reactErrorBoundary: 'document.querySelector(".error-banner")?.innerText ?? null'
};
for (const [name, expr] of Object.entries(probes)) {
  const r = await Runtime.evaluate({ expression: expr, returnByValue: true });
  console.log(`[probe ${name}] ${JSON.stringify(r.result.value)}`);
}

// Filter to interesting network (translation API + assets)
console.log(`[network] ${networkEvents.length} events total`);
const ai = networkEvents.filter((e) => e.url.includes('cloudflare.com') || e.url.includes('googleapis'));
for (const e of ai) console.log(`[net-ai] ${e.method ?? ''} ${e.status ?? ''} ${e.url}`);

// Screenshot.
const { data } = await Page.captureScreenshot({ format: 'png' });
const out = 'debug-snapshot.png';
writeFileSync(out, Buffer.from(data, 'base64'));
console.log(`[screenshot] ${out} (${data.length} base64 chars)`);

await client.close();
process.exit(0);
