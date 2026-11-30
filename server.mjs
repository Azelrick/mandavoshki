import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { act, actor, botAction, options, rules, startGame } from './public/rules.mjs';

const rooms = new Map();
const files = new Map(Object.entries({
  '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  '/app.mjs': ['app.mjs', 'text/javascript'], '/rules.mjs': ['rules.mjs', 'text/javascript'],
}).map(([path, [file, mime]]) => [path, [readFileSync(new URL('./public/' + file, import.meta.url)), mime]]));
const roll = () => randomInt(1, 7);
const member = (seat, name, bot = false) => ({
  seat, name, bot, ready: bot, token: randomUUID(), streams: new Set(), offline: Date.now(),
});
const visible = ({ seat, name, bot, ready, streams }) => ({ seat, name, bot, ready, connected: bot || streams.size > 0 });
function begin(room) {
  const players = [...room.players].sort((a,b) => a.seat - b.seat).map(({seat, name}) => ({seat, name}));
  room.game = startGame(players, room.seconds, Date.now(), room.randomFirst ? randomInt(players.length) : 0);
  room.botAt = Date.now() + 850;
}
function snapshot(room) {
  return {
    code: room.code, host: room.host, seconds: room.seconds, randomFirst: room.randomFirst, players: room.players.map(visible),
    game: room.game, moves: room.game ? options(room.game) : [],
  };
}
function emit(room) {
  const message = 'data: ' + JSON.stringify(snapshot(room)) + '\n\n';
  for (const player of room.players) for (const stream of player.streams) { if (!stream.writableEnded && !stream.destroyed) stream.write(message); }
}
function remove(room, p) {
  const streams = [...p.streams];
  p.streams.clear();
  for (const stream of streams) stream.end();
  if (room.game) {
    p.bot = true;
    p.token = randomUUID();
    if (room.host === p.seat) room.host = room.players.find(player => !player.bot)?.seat;
    const event = p.name + ' покидает партию. Его фишками управляет бот.';
    room.game.event = event;
    room.game.history.unshift(event);
  } else {
    room.players = room.players.filter(player => player !== p);
    if (room.host === p.seat) room.host = room.players.find(player => !player.bot)?.seat;
  }
  if (!room.players.some(player => !player.bot)) rooms.delete(room.code);
  else emit(room);
}
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 4096) fail('Слишком большой запрос.', 413);
  }
  try { return JSON.parse(data); } catch { fail('Некорректный запрос.'); }
}
function roomFor(code) {
  const room = rooms.get(String(code ?? '').toUpperCase());
  if (!room) fail('Комната с таким кодом не найдена.', 404);
  return room;
}
function playerFor(room, token) {
  const player = room.players.find(p => !p.bot && p.token === token);
  if (!player) fail('Место в комнате больше недоступно.', 401);
  return player;
}
function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
export async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && files.has(url.pathname)) {
      const [data, mime] = files.get(url.pathname);
      res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
      return res.end(data);
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      const room = roomFor(url.searchParams.get('code'));
      const p = playerFor(room, url.searchParams.get('token'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
      p.streams.add(res);
      const disconnect = () => {
        if (!p.streams.delete(res)) return;
        if (!p.streams.size) p.offline = Date.now();
        emit(room);
      };
      res.on('close', disconnect);
      res.on('error', disconnect);
      return emit(room);
    }
    if (req.method !== 'POST' || url.pathname !== '/api/room') fail('Страница не найдена.', 404);
    const data = await body(req);
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Некорректный запрос.');
    if (data.type === 'create' || data.type === 'join') {
      const name = typeof data.name === 'string' ? data.name.trim().slice(0, 24) : '';
      if (!name) fail('Введите имя игрока.');
      let room;
      if (data.type === 'create') {
        let code;
        do { code = randomInt(36 ** 5).toString(36).toUpperCase().padStart(5, '0'); } while (rooms.has(code));
        room = { code, host: null, seconds: rules.defaultTimer, randomFirst: false, players: [], game: null, botAt: 0 };
        rooms.set(code, room);
      } else room = roomFor(data.code);
      if (room.game) fail('Партия в этой комнате уже началась.', 409);
      if (room.players.length >= 4) fail('В комнате нет свободных мест.', 409);
      const available = [0, 1, 2, 3].filter(seat => room.players.every(p => p.seat !== seat));
      const seat = data.seat ?? available[0];
      if (!available.includes(seat)) fail('Этот цвет уже занят. Выберите другой или свободный автоматически.', 409);
      if (room.host === null) room.host = seat;
      const p = member(seat, name);
      p.ready = room.host === seat;
      room.players.push(p);
      emit(room);
      return json(res, { token: p.token, seat, state: snapshot(room) });
    }
    const room = roomFor(data.code);
    const p = playerFor(room, data.token);
    if (data.type === 'resume') return json(res, { state: snapshot(room) });
    if (data.type === 'leave') {
      remove(room, p);
      return json(res, {});
    }
    if (room.game && data.type === 'restart') {
      if (room.host !== p.seat || room.game.phase !== 'won' || data.serial !== room.game.serial) {
        fail('Новая партия сейчас недоступна.', 409);
      }
      const serial = room.game.serial + 1;
      begin(room);
      room.game.serial = serial;
    } else if (room.game) {
      if (actor(room.game).seat !== p.seat || !['roll', 'move', 'pass'].includes(data.type)) fail('Сейчас это действие недоступно.', 409);
      if (data.serial !== room.game.serial || (room.game.deadline !== null && Date.now() >= room.game.deadline) || !act(room.game, data, roll)) fail('Ход больше недоступен.', 409);
      room.botAt = Date.now() + 750;
    } else if (data.type === 'ready') p.ready = typeof data.ready === 'boolean' ? data.ready : !p.ready;
    else {
      if (p.seat !== room.host) fail('Это действие доступно создателю комнаты.', 403);
      if (data.type === 'bot') {
        const seat = [0, 1, 2, 3].find(i => room.players.every(player => player.seat !== i));
        if (seat === undefined) fail('В комнате нет свободных мест.');
        room.players.push(member(seat, 'Бот ' + (seat + 1), true));
      } else if (data.type === 'removeBot') {
        room.players = room.players.filter(player => !player.bot || player.seat !== data.seat);
      } else if (data.type === 'settings' && rules.timers.includes(data.seconds)) {
        room.seconds = data.seconds;
        room.randomFirst = data.randomFirst === true;
      }
      else if (data.type === 'start') {
        if (room.players.length < 2 || room.players.some(player => !player.ready || (!player.bot && !player.streams.size))) fail('Нужно дождаться готовности минимум двух участников.');
        begin(room);
      } else fail('Команда недоступна.');
    }
    emit(room);
    return json(res, { state: snapshot(room) });
  } catch (error) {
    if (!res.headersSent) json(res, { error: error.status ? error.message : 'Ошибка сервера.' }, error.status ?? 500);
    else res.end();
    if (!error.status) console.error(error);
  }
}
const ticker = setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    for (const p of [...room.players]) {
      if (!p.bot && !p.streams.size && now - p.offline > (room.game ? 86_400_000 : 3_600_000)) remove(room, p);
    }
    const g = room.game;
    if (!rooms.has(room.code) || !g || g.phase === 'won') continue;
    const current = room.players.find(p => p.seat === actor(g).seat);
    const action = g.deadline !== null && now >= g.deadline ? { type: 'timeout' }
      : current?.bot && now >= room.botAt ? botAction(g) : null;
    if (action && act(g, action, roll, now)) {
      room.botAt = now + 750;
      emit(room);
    }
  }
}, 250);
ticker.unref();
setInterval(() => {
  for (const room of rooms.values()) for (const p of room.players) {
    for (const stream of p.streams) { if (!stream.writableEnded && !stream.destroyed) stream.write(': heartbeat\n\n'); }
  }
}, 12000).unref();
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const server = createServer(handleRequest);
  const host = process.env.BIND_HOST ?? '0.0.0.0';
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, host, () => console.log('Мандавошки · http://localhost:' + server.address().port));
}
