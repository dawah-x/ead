const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { NoMercyEngine, COLORS } = require('./game-engine.js');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';
const rooms = new Map();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const BOT_NAMES = [
  { name: 'রাফি', short: 'RF' },
  { name: 'মায়া', short: 'MY' }
];

function makeCode() {
  let code;
  do { code = randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
  return code;
}

function makeToken() { return randomBytes(24).toString('base64url'); }
function cleanName(value, fallback) {
  const name = String(value || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 18);
  return name || fallback;
}
function json(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  response.end(JSON.stringify(value));
}
async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 16_384) throw new Error('request-too-large');
  }
  return body ? JSON.parse(body) : {};
}
function resolveSeat(room, token) { return room.seats.find(seat => seat && seat.token === token) || null; }
function mapPlayer(player) {
  return { id: player.id, name: player.name, short: player.short, bot: player.bot, eliminated: player.eliminated, handCount: player.hand.length };
}
function snapshot(room, seat) {
  const state = room.engine;
  return {
    roomId: room.id,
    status: room.status,
    viewerSeat: seat.id,
    hostName: room.seats[0].name,
    players: state.players.map(player => ({
      ...mapPlayer(player),
      hand: player.id === seat.id && room.status === 'started' ? player.hand : []
    })),
    discard: room.status === 'started' ? state.discard : [],
    deckCount: room.status === 'started' ? state.deck.length : 0,
    current: state.current,
    direction: state.direction,
    pending: state.pending,
    pendingLast: state.pendingLast,
    mustPlayCardId: state.mustPlayCardId,
    phase: room.status === 'started' ? state.phase : 'lobby',
    rouletteColor: state.rouletteColor,
    unoPending: state.unoPending,
    winner: state.winner,
    lastEvent: state.lastEvent && state.lastEvent.playerId !== seat.id && ['draw-wild', 'draw-playable'].includes(state.lastEvent.type)
      ? { ...state.lastEvent, card: undefined }
      : state.lastEvent
  };
}
function sendToSeat(room, seat, response) {
  if (response.destroyed || response.writableEnded) {
    seat.streams.delete(response);
    return;
  }
  response.write(`data: ${JSON.stringify(snapshot(room, seat))}\n\n`);
}
function broadcast(room) {
  for (const seat of room.seats) {
    if (!seat) continue;
    for (const response of seat.streams) sendToSeat(room, seat, response);
  }
}
function createEngine(hostName, guestName = 'বন্ধু') {
  return new NoMercyEngine({ players: [
    { name: hostName, short: 'P1', bot: false },
    { name: guestName, short: 'P2', bot: false },
    { ...BOT_NAMES[0], bot: true },
    { ...BOT_NAMES[1], bot: true }
  ] });
}
function chooseBotColor(player) {
  const counts = Object.fromEntries(COLORS.map(color => [color, 0]));
  player.hand.forEach(card => { if (counts[card.color] !== undefined) counts[card.color] += 1; });
  return COLORS.reduce((best, color) => counts[color] > counts[best] ? color : best, COLORS[0]);
}
function chooseBotCard(cards, player) {
  const score = card => {
    let value = ({ draw10: 10, draw6: 9, wildreverse4: 8, draw4: 7, draw2: 6, skipall: 5, skip: 4, reverse: 3, discardall: 2, '7': 1, '0': 0 })[card.value] ?? 0;
    if (card.value === 'discardall') value += player.hand.filter(item => item.color === card.color).length;
    return value;
  };
  return [...cards].sort((a, b) => score(b) - score(a))[0];
}
function botAction(room) {
  const engine = room.engine;
  const player = engine.players[engine.current];
  if (!player?.bot || engine.winner !== null || room.status !== 'started') return false;
  if (engine.unoPending !== null && engine.unoPending !== player.id) {
    const caught = engine.catchUno(player.id);
    if (caught.ok) return true;
  }
  if (engine.phase === 'roulette-color') {
    engine.chooseRouletteColor(chooseBotColor(player), player.id);
    return true;
  }
  if (engine.pending) {
    const stack = engine.legalCards(player.id);
    if (stack.length) {
      const card = chooseBotCard(stack, player);
      const options = {};
      if (['wild', 'draw6', 'draw10', 'wildreverse4'].includes(card.value)) options.color = chooseBotColor(player);
      if (card.value === '7') options.swapWith = engine.players.find(other => other.id !== player.id && !other.eliminated)?.id;
      engine.playCard(card.id, options);
    } else engine.drawPenalty(player.id);
    return true;
  }
  let legal = engine.legalCards(player.id);
  if (!legal.length) {
    const result = engine.drawUntilPlayable(player.id);
    if (!result.ok || !result.playableCard) return true;
    legal = [result.playableCard];
  }
  const card = chooseBotCard(legal, player);
  const options = {};
  if (['wild', 'draw6', 'draw10', 'wildreverse4'].includes(card.value)) options.color = chooseBotColor(player);
  if (card.value === '7') options.swapWith = engine.players.filter(other => other.id !== player.id && !other.eliminated).sort((a, b) => b.hand.length - a.hand.length)[0]?.id;
  engine.playCard(card.id, options);
  return true;
}
function scheduleBots(room) {
  if (room.botTimer) clearTimeout(room.botTimer);
  if (room.status !== 'started' || room.engine.winner !== null || !room.engine.players[room.engine.current]?.bot) return;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (!botAction(room)) return;
    broadcast(room);
    scheduleBots(room);
  }, 560);
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);
  try {
    if (request.method === 'POST' && pathname === '/api/rooms') {
      const body = await readBody(request);
      const id = makeCode();
      const host = { id: 0, name: cleanName(body.name, 'খেলোয়াড় ১'), token: makeToken(), streams: new Set() };
      const room = { id, status: 'waiting', seats: [host, null], engine: createEngine(host.name), botTimer: null };
      rooms.set(id, room);
      return json(response, 201, { roomId: id, token: host.token, seat: host.id, status: room.status });
    }
    const joinMatch = pathname.match(/^\/api\/rooms\/([A-F0-9]{6})\/join$/);
    if (request.method === 'POST' && joinMatch) {
      const room = rooms.get(joinMatch[1]);
      if (!room) return json(response, 404, { error: 'রুমটি পাওয়া যায়নি। কোডটি আবার দেখো।' });
      if (room.status !== 'waiting' || room.seats[1]) return json(response, 409, { error: 'এই রুমে ইতিমধ্যে খেলা শুরু হয়েছে বা রুম পূর্ণ।' });
      const body = await readBody(request);
      const guest = { id: 1, name: cleanName(body.name, 'খেলোয়াড় ২'), token: makeToken(), streams: new Set() };
      room.seats[1] = guest;
      room.engine = createEngine(room.seats[0].name, guest.name);
      room.status = 'started';
      broadcast(room);
      scheduleBots(room);
      return json(response, 201, { roomId: room.id, token: guest.token, seat: guest.id, status: room.status });
    }
    const eventsMatch = pathname.match(/^\/api\/rooms\/([A-F0-9]{6})\/events$/);
    if (request.method === 'GET' && eventsMatch) {
      const room = rooms.get(eventsMatch[1]);
      const seat = room && resolveSeat(room, url.searchParams.get('token'));
      if (!room || !seat) return json(response, 401, { error: 'রুম বা reconnect code সঠিক নয়।' });
      response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      response.write('retry: 1200\n\n');
      seat.streams.add(response);
      sendToSeat(room, seat, response);
      const heartbeat = setInterval(() => { if (!response.destroyed) response.write(': keep-alive\n\n'); }, 20_000);
      response.on('close', () => { clearInterval(heartbeat); seat.streams.delete(response); });
      return;
    }
    const actionMatch = pathname.match(/^\/api\/rooms\/([A-F0-9]{6})\/action$/);
    if (request.method === 'POST' && actionMatch) {
      const room = rooms.get(actionMatch[1]);
      if (!room) return json(response, 404, { error: 'রুমটি আর চালু নেই।' });
      const body = await readBody(request);
      const seat = resolveSeat(room, body.token);
      if (!seat) return json(response, 401, { error: 'রুমের পরিচয় মেলেনি। আবার রুমে যোগ দাও।' });
      if (room.status !== 'started') return json(response, 409, { error: 'বন্ধু যোগ না দেওয়া পর্যন্ত অপেক্ষা করো।' });
      if (room.engine.players[room.engine.current]?.bot) return json(response, 409, { error: 'এখন কম্পিউটার বটের পালা।' });
      let result;
      if (body.action === 'play') result = room.engine.playCard(body.cardId, body.options || {});
      else if (body.action === 'draw') result = room.engine.pending ? room.engine.drawPenalty(seat.id) : room.engine.drawPowerCard(seat.id);
      else if (body.action === 'uno') result = { ok: room.engine.callUno(seat.id) };
      else if (body.action === 'roulette') result = room.engine.chooseRouletteColor(body.color, seat.id);
      else return json(response, 400, { error: 'চালটি চেনা যায়নি।' });
      if (!result.ok) return json(response, 409, { error: result.error === 'must-call-uno' ? 'আগে UNO বলো!' : result.error === 'playable-card-in-hand' ? 'তোমার হাতে খেলার মতো কার্ড আছে।' : 'এই চালটি এখন দেওয়া যাবে না।' });
      broadcast(room);
      scheduleBots(room);
      return json(response, 200, { ok: true, state: snapshot(room, seat) });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return json(response, 404, { error: 'পাওয়া যায়নি।' });
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(ROOT, relative);
    if (!filePath.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return json(response, 404, { error: 'পাওয়া যায়নি।' });
    response.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    if (request.method === 'HEAD') return response.end();
    fs.createReadStream(filePath).pipe(response);
  } catch (error) {
    if (!response.headersSent) json(response, error.message === 'request-too-large' ? 413 : 400, { error: error.message === 'request-too-large' ? 'অনুরোধটি অনেক বড়।' : 'অনুরোধটি পড়া যায়নি।' });
    else response.end();
  }
});

server.listen(PORT, HOST, () => console.log(`UNO No Mercy server listening at http://${HOST}:${PORT}`));
server.on('close', () => { for (const room of rooms.values()) if (room.botTimer) clearTimeout(room.botTimer); });
