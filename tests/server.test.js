const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const path = require('node:path');

async function freePort() {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function firstEvent(response) {
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error('SSE stream ended before its first state');
      text += new TextDecoder().decode(value);
      let boundary = text.indexOf('\n\n');
      while (boundary >= 0) {
        const frame = text.slice(0, boundary);
        text = text.slice(boundary + 2);
        const line = frame.split('\n').find(part => part.startsWith('data: '));
        if (line) return JSON.parse(line.slice(6));
        boundary = text.indexOf('\n\n');
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

test('invite rooms start a private-hand 2-human, 2-bot match and accept only the active seat', async t => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  t.after(() => child.kill('SIGTERM'));
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`game server exited with ${child.exitCode}`);
    try { if ((await fetch(base)).ok) { ready = true; break; } } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'server should start');

  const hostResponse = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host' }) });
  assert.equal(hostResponse.status, 201);
  const host = await hostResponse.json();
  assert.match(host.roomId, /^[A-F0-9]{6}$/);

  const guestResponse = await fetch(`${base}/api/rooms/${host.roomId}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Guest' }) });
  assert.equal(guestResponse.status, 201);
  const guest = await guestResponse.json();

  const [hostState, guestState] = await Promise.all([
    fetch(`${base}/api/rooms/${host.roomId}/events?token=${encodeURIComponent(host.token)}`).then(firstEvent),
    fetch(`${base}/api/rooms/${host.roomId}/events?token=${encodeURIComponent(guest.token)}`).then(firstEvent)
  ]);
  assert.equal(hostState.status, 'started');
  assert.equal(hostState.players.length, 4);
  assert.equal(hostState.players.filter(player => player.bot).length, 2);
  assert.equal(hostState.players[0].hand.length, 7);
  assert.equal(hostState.players[1].hand.length, 0);
  assert.equal(hostState.players[1].handCount, 7);
  assert.equal(guestState.players[1].hand.length, 7);
  assert.equal(guestState.players[0].hand.length, 0);
  assert.equal(guestState.players[0].handCount, 7);

  const wrongTurn = await fetch(`${base}/api/rooms/${host.roomId}/action`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: guest.token, action: 'draw' }) });
  assert.equal(wrongTurn.status, 409);

  const top = hostState.discard.at(-1);
  const activeColor = top.color === 'wild' ? top.chosenColor : top.color;
  const card = hostState.players[0].hand.find(item => ['wild', 'draw6', 'draw10', 'wildreverse4', 'roulette'].includes(item.value) || item.color === activeColor || item.value === top.value);
  const options = {};
  if (card && ['wild', 'draw6', 'draw10', 'wildreverse4'].includes(card.value)) options.color = 'blue';
  if (card?.value === '7') options.swapWith = 1;
  const actionResponse = await fetch(`${base}/api/rooms/${host.roomId}/action`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(card
      ? { token: host.token, action: 'play', cardId: card.id, options }
      : { token: host.token, action: 'draw' })
  });
  assert.equal(actionResponse.status, 200);
  const action = await actionResponse.json();
  assert.equal(action.ok, true);
  const expectedHandCount = !card ? 8
    : card.value === '7' ? 7
      : card.value === 'discardall' ? hostState.players[0].handCount - 1 - hostState.players[0].hand.filter(item => item.id !== card.id && item.color === card.color).length
        : hostState.players[0].handCount - 1;
  assert.equal(action.state.players[0].handCount, expectedHandCount);
});
