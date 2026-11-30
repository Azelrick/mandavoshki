/** @typedef {{seat:number, name:string, bot?:boolean}} Player */
/** @typedef {Player & {pieces:number[], captors:(number|null)[]}} PlayingPlayer */
/** @typedef {{id:string, piece:number, kind:string, die:number|null, to:number, path:number[][], capture: {seat:number,piece:number}|undefined}} Move */
/** @typedef {{players:PlayingPlayer[], turn:number, phase:string, dice:number[], remaining:number[], stopped:number[], compensation:number|null, compensationQueue:number[], saveOffer:number|null, winner:number|null, deadline:number, seconds:number, history:string[], event:string, serial:number, lastMove?: {seat:number,piece:number,path:number[][]}|null}} Game */

export const rules = Object.freeze({
  pieces: 6, entry: 6, compensation: 6, centerStraight: 1, centerDiagonal: 3,
  circuit: 56, laneAt: 56, finish: 60, timers: [0,30,45,60], defaultTimer: 0,
});
export const colors = [
  { name: 'Красный', symbol: '●', css: 'red' },
  { name: 'Зелёный', symbol: '▲', css: 'green' },
  { name: 'Жёлтый', symbol: '◆', css: 'yellow' },
  { name: 'Синий', symbol: '■', css: 'blue' },
];

function rotate([row, col], seat) {
  for (let i = 0; i < seat; i++) [row, col] = [14 - col, row];
  return [row, col];
}
const rightSegment = Array.from({ length: 7 }, (_, i) => [6,14-i])
  .concat(Array.from({ length: 6 }, (_, i) => [5-i,8]), [[0,7]]);
export const track = colors.flatMap((_, seat) => rightSegment.map(point => rotate(point, seat)));
// The first position is on the shared ring. The other five lead inward.
export const lanes = colors.map((_, seat) => Array.from({ length: 6 }, (_, i) => rotate([7,14-i], seat)));
export const entrances = lanes.map(lane => lane[0]);
export const centerCells = colors.map((_, seat) => rotate([6,8], seat));
export const globalCell = (seat, position) => (seat * 14 + position) % rules.circuit;
export function inFinalLane(pos) { return pos >= rules.laneAt && pos <= rules.finish; }
export const shelters = colors.map((_, seat) => {
  const entrance = rotate([8,13], seat);
  return { cell: rotate([9,13], seat), entrance, exit: rotate([8,14], seat),
    checkpoint: track.findIndex(point => String(point) === String(entrance)) };
});
// Shelter positions retain the corresponding personal progress as an offset.
const shelterStart = rules.finish + 1;
export const pieceStatus = Object.freeze({ home: -1, prisoner: -2, ready: -3 });
export function coordinates(seat, pos) {
  if (pos >= shelterStart) return shelters.find(s => s.checkpoint === globalCell(seat, pos - shelterStart))?.cell;
  if (inFinalLane(pos)) return lanes[seat][pos - rules.laneAt + 1];
  return track[globalCell(seat, pos)];
}

// Endpoints are offsets along the individual route, independent of the color.
const shortcuts = [
  { from:6, to:20, die:1, kind:'straight' },
  { from:20, to:34, die:1, kind:'straight' },
  { from:34, to:48, die:1, kind:'straight' },
  { from:6, to:34, die:3, kind:'diagonal' },
  { from:20, to:48, die:3, kind:'diagonal' },
];

/** @param {Game} game */
export function actor(game) {
  return game.players[game.compensation ?? game.turn];
}
/** @param {Player[]} players @param {number} seconds */
export function startGame(players, seconds, now = Date.now(), first = 0) {
  return {
    players: players.map(p => ({
      ...p, pieces: Array(rules.pieces).fill(pieceStatus.home),
      captors: Array(rules.pieces).fill(null),
    })),
    turn: first, dice: [], remaining: [], stopped: [], compensation: null,
    compensationQueue: [], saveOffer: null,
    winner: null, deadline: deadline(seconds, now), seconds, phase: 'roll',
    history: ['Партия началась.'], event: 'Партия началась.', serial: 0,
  };
}
const deadline = (seconds, now) => seconds ? now + seconds * 1000 : null;

/** @param {Game} game @returns {Move[]} */
function rawMoves(game) {
  const player = actor(game);
  const { seat } = player;
  const cells = new Map();
  for (const p of game.players) p.pieces.forEach((pos, piece) => {
    if (pos < 0) return;
    cells.set(String(coordinates(p.seat, pos)), { seat: p.seat, piece });
  });
  const compensating = game.compensation !== null;
  const dice = compensating ? [rules.compensation] : game.remaining;
  /** @type {Move[]} */
  const moves = [];
  player.pieces.forEach((pos, piece) => {
    function offer(kind, die, to, path = [], capture = undefined) {
      moves.push({ id: [die ?? 'free', piece, kind, to].join(':'), die, piece, kind, to, path, capture });
    }
    function add(kind, die, to, path) {
      if (path.slice(0, -1).some(point => cells.has(String(point)))) return;
      const landing = cells.get(String(path.at(-1)));
      if (landing && (landing.seat === seat || kind === 'shelter' || inFinalLane(to))) return;
      offer(kind, die, to, path, landing);
    }
    const shelter = pos >= 0 && !inFinalLane(pos) &&
      shelters.find(s => s.checkpoint === globalCell(seat, pos >= shelterStart ? pos - shelterStart : pos));
    if (game.saveOffer === piece && shelter && pos < rules.laneAt) {
      add('shelter', null, shelterStart + pos, [shelter.cell]);
    }
    if (compensating ? game.saveOffer !== null : game.stopped.includes(piece)) return;
    for (const die of new Set(dice)) {
      if (pos === pieceStatus.home || pos === pieceStatus.prisoner) {
        if (!compensating && die === rules.entry) {
          if (pos === pieceStatus.home) offer('charge', die, pieceStatus.ready);
          else offer('ransom', die, pieceStatus.home);
        }
        continue;
      }
      if (pos >= shelterStart && cells.has(String(shelter.entrance))) continue;
      const from = pos === pieceStatus.ready ? -1 : pos >= shelterStart ? pos - shelterStart : pos;
      const to = from + die;
      if (to <= rules.finish) {
        const path = Array.from({ length: die }, (_, i) => coordinates(seat, from + i + 1));
        const kind = pos === pieceStatus.ready ? 'enter' : pos >= shelterStart ? 'shelterExit'
          : inFinalLane(from) ? 'finalWalk' : inFinalLane(to) ? 'finalEntry' : 'walk';
        add(kind, die, to, path);
      }
      if (compensating || pos >= rules.laneAt) continue;
      for (const edge of shortcuts) {
        if (edge.from !== pos || edge.die !== die) continue;
        add(edge.kind, die, edge.to, [coordinates(seat, edge.to)]);
      }
    }
  });
  return moves;
}

/** @param {Game} game @param {Move} move */
function applyMove(game, move) {
  const player = actor(game);
  const formerCaptor = player.captors[move.piece];
  player.pieces[move.piece] = move.to;
  player.captors[move.piece] = null;
  game.saveOffer = null;
  if (move.capture) {
    const victim = game.players.find(p => p.seat === move.capture.seat);
    victim.pieces[move.capture.piece] = pieceStatus.prisoner;
    victim.captors[move.capture.piece] = player.seat;
    if (game.compensation === null) game.stopped.push(move.piece);
  }
  if (game.compensation === null && move.die !== null) {
    game.remaining.splice(game.remaining.indexOf(move.die), 1);
    if (move.kind === 'ransom') {
      game.compensationQueue.push(game.players.findIndex(p => p.seat === formerCaptor));
    }
  }
  if (move.to >= 0 && move.to < rules.laneAt &&
      shelters.some(s => s.checkpoint === globalCell(player.seat, move.to))) {
    const blocked = game.players.some(p => p.pieces.some(pos =>
      pos >= shelterStart && globalCell(p.seat, pos - shelterStart) === globalCell(player.seat, move.to)));
    if (!blocked) game.saveOffer = move.piece;
  }
}
function afterMove(game, move) {
  const preview = structuredClone(game);
  applyMove(preview, move);
  return preview;
}
function canUse(game, needed) {
  if (needed === 0) return true;
  if (won(actor(game))) return false;
  return rawMoves(game).some(move => canUse(afterMove(game, move), needed - Number(move.die !== null)));
}
/** @param {Game} game */
export function options(game) {
  if (game.phase !== 'move') return [];
  const moves = rawMoves(game);
  if (game.compensation !== null) return moves;
  for (let needed = game.remaining.length; needed > 0; needed--) {
    const allowed = moves.filter(move => canUse(afterMove(game, move), needed - Number(move.die !== null)));
    if (allowed.length) return allowed;
  }
  return moves;
}
export function canPass(game, moves = options(game)) {
  return game.phase === 'move' && game.saveOffer !== null && !moves.some(move => move.die !== null);
}
function note(game, message) {
  game.event = message;
  game.history.unshift(message);
  game.history.length = Math.min(game.history.length, 80);
}
function settle(game, now) {
  if (options(game).length) return;
  if (game.compensation === null && game.remaining.length) {
    note(game, 'Оставшиеся кубики сгорели.');
    game.remaining = [];
  }
  game.compensation = null;
  while (game.compensationQueue.length) {
    game.compensation = game.compensationQueue.shift();
    const player = actor(game);
    if (rawMoves(game).length) {
      note(game, player.name + ' получает компенсационный ход на 6.');
      return;
    }
    note(game, player.name + ' · бесплатный выкуп: нет полного хода на 6.');
    game.compensation = null;
  }
  if (game.dice[0] !== game.dice[1]) game.turn = (game.turn + 1) % game.players.length;
  game.phase = 'roll';
  game.stopped = [];
}
export function inHomeRow(pos) { return pos === rules.laneAt - 1 || inFinalLane(pos); }
export function lostSeats(game) {
  return game.phase === 'won' ? game.players.filter(p => p.seat !== game.winner).map(p => p.seat) : [];
}
function won(player) {
  return player.pieces.every(inHomeRow) && new Set(player.pieces).size === rules.pieces;
}
/** @param {Game} game @param {{type:string,id?:string}} action @param {()=>number} random */
export function act(game, action, random, now = Date.now()) {
  if (game.phase === 'won') return false;
  const player = actor(game);
  if (action.type === 'timeout') {
    if (game.deadline === null || now < game.deadline) return false;
    const automatic = botAction(game);
    if (!automatic) return false;
    note(game, player.name + ' · время истекло, действие выбрано автоматически.');
    return act(game, automatic, random, now);
  }
  if (action.type === 'roll' && game.phase === 'roll') {
    game.lastMove = null;
    game.dice = [random(), random()];
    game.remaining = [...game.dice];
    game.phase = 'move';
    note(game, player.name + ' бросает кубики · ' + game.dice.join(' + '));
  } else if (action.type === 'move') {
    const move = options(game).find(m => m.id === action.id);
    if (!move) return false;
    const compensating = game.compensation !== null;
    applyMove(game, move);
    game.lastMove = { seat: player.seat, piece: move.piece, path: move.path };
    const description = { ransom: 'выкупает фишку.', charge: 'заряжает фишку.', enter: 'выводит фишку на поле.',
      shelter: 'прячет фишку в сейве.', shelterExit: 'выводит фишку из сейва.' };
    note(game, player.name + ' ' + (description[move.kind] ?? 'передвигает фишку.'));
    if (move.capture) note(game, player.name + ' берёт фишку соперника в плен.');
    if (won(player)) {
      game.phase = 'won';
      game.winner = player.seat;
      note(game, player.name + ' побеждает!');
    } else if (compensating && game.saveOffer === null) {
      // The completed compensation is no longer eligible for another move.
      game.compensation = null;
    }
  } else if (action.type === 'pass' && canPass(game)) {
    game.lastMove = null;
    game.saveOffer = null;
    game.compensation = null;
  } else return false;
  if (game.phase !== 'won') settle(game, now);
  game.deadline = deadline(game.seconds, now);
  game.serial++;
  return true;
}
export function botAction(game) {
  if (game.phase === 'roll') return { type: 'roll' };
  const moves = options(game);
  if (canPass(game, moves)) return { type: 'pass' };
  const final = moves.filter(move => inHomeRow(move.to)).sort((a, b) => b.to - a.to)[0];
  const best = final ?? moves.find(m => m.kind === 'ransom') ?? moves.find(m => m.kind === 'enter') ??
    moves.find(m => m.kind === 'charge') ?? moves.find(m => m.kind === 'diagonal' || m.kind === 'straight') ??
    moves.find(m => m.die !== null) ?? moves[0];
  return best && { type: 'move', id: best.id };
}
