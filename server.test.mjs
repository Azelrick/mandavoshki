import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { handleRequest } from './server.mjs';

class Response extends EventEmitter {
  frames = [];
  writeHead(status) { this.status = status; this.headersSent = true; }
  write(value) { assert.equal(this.writableEnded, undefined); this.frames.push(value); }
  end(value) { this.payload = value; this.writableEnded = true; }
  get state() { return JSON.parse(this.frames.at(-1).slice(6)); }
}
async function request(method, url, data) {
  const req = Object.assign(Readable.from(data ? [JSON.stringify(data)] : []), { method, url });
  const res = new Response();
  await handleRequest(req, res);
  return res;
}
const post = data => request('POST', '/api/room', data);
const decode = res => JSON.parse(res.payload);

test('комнаты, готовность, синхронизация, защита хода, переподключение и выход', async () => {
  assert.equal((await request('GET', '/')).status, 200);
  assert.equal((await post({ type: 'join', name: 'Гость', code: 'XXXXX' })).status, 404);
  const owner = decode(await post({ type: 'create', name: 'Создатель' }));
  const code = owner.state.code;
  assert.equal((await post({ type: 'join', name: 'Дубль цвета', code, seat: owner.seat })).status, 409);
  const guest = decode(await post({ type: 'join', name: 'Гость', code, seat: 1 }));
  assert.equal(guest.seat, 1);
  const send = (player, type, extra) => post({ token: player.token, code, type, ...extra });
  const connect = player => request('GET', '/api/events?' + new URLSearchParams({ token: player.token, code }));
  const first = await connect(owner);
  const second = await connect(guest);
  assert.deepEqual(first.state, second.state);
  assert.equal(JSON.stringify(first.state).includes(owner.token), false);
  assert.equal((await send(owner, 'start')).status, 400);
  await send(owner, 'settings', { seconds: 30 });
  assert.equal(second.state.seconds, 30);
  assert.equal((await send(guest, 'settings', { seconds: 60 })).status, 403);
  await send(owner, 'bot');
  await send(owner, 'bot');
  assert.equal((await post({ type: 'join', name: 'Опоздавший', code })).status, 409);
  await send(guest, 'ready', { ready: true });
  await send(guest, 'ready', { ready: true });
  assert.equal((await send(owner, 'start')).status, 200);
  assert.deepEqual(first.state, second.state);
  assert.equal((await send(guest, 'roll', { serial: 0 })).status, 409);
  assert.equal((await send(owner, 'roll', { serial: 0 })).status, 200);
  assert.equal(first.state.game.dice.length, 2);
  assert.ok(first.state.game.dice.every(value => value >= 1 && value <= 6));
  assert.equal(first.state.game.serial, 1);
  assert.equal((await send(owner, 'roll', { serial: 0 })).status, 409);
  const current = first.state.game.players[first.state.game.turn].seat;
  const actor = current === owner.seat ? owner : guest;
  assert.equal((await send(actor, 'move', { serial: 1, id: '6:9:charge:-3' })).status, 409);
  assert.equal(first.state.game.serial, 1);
  assert.deepEqual(first.state, second.state);
  second.emit('close');
  assert.equal(first.state.players.find(p => p.seat === guest.seat).connected, false);
  const reconnected = await connect(guest);
  assert.deepEqual(first.state, reconnected.state);
  assert.equal((await send(guest, 'leave')).status, 200);
  assert.equal(reconnected.writableEnded, true);
  assert.equal(first.state.players.find(p => p.seat === guest.seat).bot, true);
  assert.equal((await send(guest, 'resume')).status, 401);
  await send(owner, 'leave');
});
