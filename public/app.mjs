import { act, actor, botAction, canPass, centerCells, colors, coordinates, entrances, globalCell, inFinalLane, inHomeRow, lanes, lostSeats, options, pieceStatus, rules, shelters, startGame, track } from './rules.mjs';

const $ = (selector, root = document) => root.querySelector(selector);
const board = $('#board');
const panel = $('#panel');
const tiles = new Map();
const readyZones = new Map();
const homeZones = new Map();
const draggable = new WeakMap();
let selectedPiece;
let drag, suppressBoardClick = false;
const tokens = new Map();
const storage = {
  get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { value === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, value); } catch {} },
};
let state, session, source, connected = false, pending = false, local = false;
let sound = false, audio, error = '', botAt = 0, paintedSerial, paintedGame, copied = false;
let invite = new URL(location.href).searchParams.get('room');
const dice = ['◇', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const corners = [[0,9],[0,0],[9,0],[9,9]];
let hotseat = false, randomFirst = false;

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function place(el, row, col) {
  el.style.top = row / 15 * 100 + '%';
  el.style.left = col / 15 * 100 + '%';
}
function rotateBase(seat, row, col) {
  for (let side = 0; side < (1 - seat + 4) % 4; side++) [row, col] = [col, 6 - row];
  return [row, col];
}
const baseZones = [
  { key: 'prison', label: 'Пленные', bounds: [0.2, 0.2, 2.95, 4.1] },
  { key: 'home', label: 'Болото', bounds: [3.05, 0.2, 5.8, 4.1] },
  { key: 'ready', label: 'Готовы', bounds: [0.2, 4.2, 5.8, 5.8] },
];
function basePoint(seat, zone, index) {
  const local = zone === 'prison' ? [1.14 + Math.floor(index / 6) * .68, .54 + (index % 6) * .64]
    : zone === 'ready' ? [1.56 + Math.floor(index / 2) * 1.4, 4.56 + (index % 2) * .82]
      : [3.84 + Math.floor(index / 3) * .8, .95 + (index % 3) * 1.16];
  const [y, x] = rotateBase(seat, ...local);
  return [corners[seat][0] + y, corners[seat][1] + x];
}
function addBaseZones(base, seat) {
  for (const { key, label, bounds: [top, left, bottom, right] } of baseZones) {
    const [y1, x1] = rotateBase(seat, top, left);
    const [y2, x2] = rotateBase(seat, bottom, right);
    const zone = make('div', 'base-zone zone-' + key);
    zone.style.top = Math.min(y1, y2) / 6 * 100 + '%';
    zone.style.left = Math.min(x1, x2) / 6 * 100 + '%';
    zone.style.width = Math.abs(x2 - x1) / 6 * 100 + '%';
    zone.style.height = Math.abs(y2 - y1) / 6 * 100 + '%';
    if (key === 'ready') readyZones.set(seat, zone);
    if (key === 'home') homeZones.set(seat, zone);
    zone.append(make('span', 'zone-label', label));
    base.append(zone);
  }
}
function buildBoard() {
  const center = make('div', 'center');
  center.textContent = '1 · 3';
  center.title = 'Переходы: 1 прямо, 3 по диагонали';
  board.append(center);
  for (const [seat, color] of colors.entries()) {
    const base = make('div', 'base ' + color.css + ' base-side-' + seat);
    place(base, ...corners[seat]);
    addBaseZones(base, seat);
    board.append(base);
  }
  function tile(row, col, css = '', symbol = '') {
    const el = make('button', 'tile ' + css, symbol);
    el.type = 'button';
    el.tabIndex = -1;
    el.setAttribute('aria-label', 'Клетка ' + (row + 1) + ', ' + (col + 1));
    place(el, row, col);
    tiles.set(row + ',' + col, el);
    el.onclick = () => {
      if (selectedPiece === undefined) return;
      choose(el.moves);
    };
    el.onpointerenter = () => { if (!drag) previewPath(el.moves ?? []); };
    el.onpointerleave = () => { if (!drag) previewPath([]); };
    el.onfocus = () => previewPath(el.moves ?? []);
    el.onblur = () => previewPath([]);
    board.append(el);
    return el;
  }
  track.forEach(([row, col], i) => {
    const seat = colors.findIndex((_, index) => globalCell(index, 0) === i);
    const color = colors[seat];
    const entrance = shelters.findIndex(shelter => String(shelter.entrance) === String([row, col]));
    const exit = shelters.some(shelter => String(shelter.exit) === String([row, col]));
    const portal = entrances.findIndex(point => String(point) === String([row,col]));
    const css = [color && 'tinted ' + color.css, entrance >= 0 && 'shelter-entrance', exit && 'shelter-exit',
      portal >= 0 && 'center-portal ' + colors[portal].css, centerCells.some(point => String(point) === String([row,col])) && 'center-zone'].filter(Boolean).join(' ');
    const square = tile(row, col, css, color ? color.symbol : portal >= 0 ? '⌂' : entrance >= 0 ? '⇥' : exit ? '⇢' : '');
    if (color) square.title = color.name + ': старт';
    if (portal >= 0) square.title = colors[portal].name + ': вход в Хату · общая клетка';
    if (exit) square.title = 'Выход из безопасного домика';
    if (entrance >= 0) square.title = 'Добровольный вход в сейв-домик без кубика';
  });
  shelters.forEach(({ cell }, seat) => {
    const square = tile(...cell, 'shelter-cell ' + colors[seat].css, '⌂');
    square.title = 'Безопасный домик';
  });
  lanes.forEach((lane, seat) => lane.forEach(([row, col], i) => {
    const color = colors[seat];
    if (i === 0) return;
    const square = tile(row, col, 'tinted ' + color.css);
    square.title = color.name + ': внутренняя клетка Хаты';
  }));
}
function point(seat, pos) {
  const [row, col] = coordinates(seat, pos);
  return [row + .5, col + .5];
}
function drawBoard(game, moves) {
  const players = game?.players ?? (state?.players ?? colors.map((_, seat) => ({ seat })))
    .map(p => ({ ...p, pieces: Array(rules.pieces).fill(pieceStatus.home) }));
  const active = game ? actor(game).seat : undefined;
  const group = new Map();
  const prisonerCounts = new Map();
  for (const player of players) player.pieces.forEach((pos, piece) => {
    const choices = player.seat === active ? moves.filter(m => m.piece === piece) : [];
    const captor = player.captors?.[piece];
    const zone = ({
      [pieceStatus.prisoner]: 'prison',
      [pieceStatus.ready]: 'ready',
      [pieceStatus.home]: 'home',
    })[pos] ?? null;
    let location;
    if (zone === 'prison') {
      const index = prisonerCounts.get(captor) ?? 0;
      prisonerCounts.set(captor, index + 1);
      location = basePoint(captor, zone, index);
    } else location = zone ? basePoint(player.seat, zone, piece) : point(player.seat, pos);
    const [row, col] = location;
    const key = row + ',' + col;
    if (!group.has(key)) group.set(key, []);
    group.get(key).push({ player, pos, piece, row, col, zone, choices });
  });
  const used = new Set();
  for (const tile of tiles.values()) tile.classList.remove('target');
  for (const zone of readyZones.values()) zone.classList.remove('target');
  for (const zone of homeZones.values()) zone.classList.remove('target');
  for (const items of group.values()) items.forEach(({ player, pos, piece, row, col, zone, choices }, index) => {
    const key = player.seat + '-' + piece;
    used.add(key);
    const color = colors[player.seat];
    let el = tokens.get(key);
    if (!el) {
      el = make('button', 'token');
      el.append(make('span', 'token-number', String(piece + 1)), make('span', 'token-symbol', color.symbol));
      el.type = 'button';

      tokens.set(key, el);
      board.append(el);
    }
    const legal = choices.length > 0;
    draggable.set(el, { seat: player.seat, piece, choices });
    el.onclick = () => {
      if (selectedPiece !== undefined && pos >= 0 && !legal) {
        const tile = tiles.get(String(coordinates(player.seat,pos)));
        if (tile?.moves?.length) return choose(tile.moves);
      }
      if (!legal) return explainPiece(player, pos, piece);
      selectedPiece = piece;
      showTargets(draggable.get(el));
    };
    el.onpointerenter = event => {
      if (event.pointerType === 'mouse' && legal && selectedPiece === undefined && !drag) showTargets(draggable.get(el));
    };
    el.onpointerleave = () => {
      if (selectedPiece === undefined && !drag) showTargets();
    };
    el.className = ['token', color.css, legal && 'legal', zone && 'token-' + zone, items.length > 1 && 'stack'].filter(Boolean).join(' ');
    el.tabIndex = legal ? 0 : -1;
    if (legal) el.removeAttribute('aria-disabled');
    else el.setAttribute('aria-disabled', 'true');
    el.style.opacity = '1';
    el.setAttribute('aria-label', color.name + ', фишка ' + (piece + 1) + (zone ? ({ prison: ', в плену', ready: ', готова к выходу', home: ', на базе' })[zone] : inFinalLane(pos) ? ', на финишной дорожке' : ''));
    const from = [parseFloat(el.style.top) * .15, parseFloat(el.style.left) * .15];
    if (game?.serial !== paintedSerial) el.routeAnimation?.cancel();
    const shift = items.length > 1 ? (index - (items.length - 1) / 2) * .33 : 0;
    place(el, row + shift, col + shift);
    const lastMove = game?.lastMove;
    if (game?.serial === paintedSerial + 1 && lastMove?.seat === player.seat && lastMove.piece === piece &&
        lastMove.path.length > 1 && from.every(Number.isFinite) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.routeAnimation?.cancel();
      el.classList.add('following-route');
      const points = [from, ...lastMove.path.map(([r,c]) => [r+.5,c+.5])];
      points[points.length-1] = [row+shift,col+shift];
      const animation = el.animate(points.map(([r,c]) => ({top: r / 15 * 100 + '%', left: c / 15 * 100 + '%'})), { duration: 350 });
      el.routeAnimation = animation;
      animation.onfinish = () => el.classList.remove('following-route');
    }
  });
  for (const [key, el] of tokens) if (!used.has(key)) {
    el.remove();
    tokens.delete(key);
  }
}
function dropChoices(event) {
  const rect = board.getBoundingClientRect();
  const row = Math.floor((event.clientY - rect.top) * 15 / rect.height);
  const col = Math.floor((event.clientX - rect.left) * 15 / rect.width);
  return drag.choices.filter(move => {
    if (move.kind === 'charge' || move.kind === 'ransom') {
      const zones = move.kind === 'charge' ? readyZones : homeZones;
      const zone = zones.get(drag.seat).getBoundingClientRect();
      return event.clientX >= zone.left && event.clientX <= zone.right &&
        event.clientY >= zone.top && event.clientY <= zone.bottom;
    }
    if (move.to < 0) return false;
    const [r, c] = coordinates(drag.seat, move.to);
    return r === row && c === col;
  });
}
function explainPiece(player, pos, piece) {
  const game = state?.game;
  if (!game || game.phase === 'won') return;
  if (actor(game).seat !== player.seat || (!local && session.seat !== player.seat)) return setError('Сейчас ходит другой игрок.');
  if (game.phase === 'roll') return setError('Сначала бросьте кубики.');
  if (game.compensation === null && game.stopped.includes(piece)) return setError('После захвата эта фишка закончила ход.');
  if (pos === pieceStatus.home || pos === pieceStatus.prisoner) return setError('Для зарядки или выкупа нужна доступная шестёрка.');
  if (pos === rules.finish) return setError('Фишка уже на последней позиции Хаты.');
  setError('У этой фишки нет доступного хода с оставшимися кубиками.');
}
function previewPath(moves) {
  const path = new Set(moves.flatMap(move => move.path.map(String)));
  for (const [key, tile] of tiles) tile.classList.toggle('path', path.has(key));
}
function showTargets(data) {
  previewPath([]);
  for (const [key, tile] of tiles) {
    tile.moves = data?.choices.filter(move => move.to >= 0 && String(coordinates(data.seat, move.to)) === key) ?? [];
    tile.classList.toggle('target', tile.moves.length > 0);
    tile.tabIndex = tile.moves.length && selectedPiece !== undefined ? 0 : -1;
    if (tile.moves.length) tile.dataset.dice = [...new Set(tile.moves.map(move => move.die ?? '↪'))].join('/');
    else delete tile.dataset.dice;
  }
  for (const [seat, zone] of readyZones) zone.classList.toggle('target', seat === data?.seat && data.choices.some(m => m.kind === 'charge'));
  for (const [seat, zone] of homeZones) zone.classList.toggle('target', seat === data?.seat && data.choices.some(m => m.kind === 'ransom'));
}
function choose(choices = []) {
  if (choices.length === 1) return command('move', { id: choices[0].id });
  if (choices.length > 1) {
    const dialog = $('#choice-dialog');
    const labels = { straight: 'напрямик', diagonal: 'по диагонали', shelter: 'в сейв' };
    $('.choice-list', dialog).replaceChildren(...choices.map(move => button(
      (move.die ?? 'Бесплатно') + ' · ' + (labels[move.kind] ?? 'по маршруту'),
      'secondary', () => { dialog.close(); command('move', { id: move.id }); })));
    dialog.showModal();
  } else setError('Эта цель недоступна для выбранной фишки. Доступные цели отмечены на поле.');
}
function positionGhost(event) {
  drag.ghost.style.left = event.clientX + 'px';
  drag.ghost.style.top = event.clientY - (drag.touch ? 24 : 15) + 'px';
  const choices = dropChoices(event);
  drag.ghost.classList.toggle('drop-ready', choices.length > 0);
  previewPath(choices);
  for (const tile of tiles.values()) tile.classList.toggle('drop-hover', choices.some(move => tile.moves?.includes(move)));
}
function beginDrag(event) {
  if (!drag || drag.ghost) return;
  const ghost = drag.token.cloneNode(true);
  ghost.className = 'token drag-ghost ' + colors[drag.seat].css;
  ghost.tabIndex = -1;
  const size = drag.token.getBoundingClientRect().width;
  ghost.style.width = ghost.style.height = size + 'px';
  ghost.setAttribute('aria-hidden', 'true');
  document.body.append(ghost);
  drag.ghost = ghost;
  drag.token.classList.add('drag-source');
  showTargets(drag);
  positionGhost(event);
}
document.addEventListener('pointerdown', event => {
  if (drag && event.pointerId !== drag.pointer) cancelDrag();
}, true);
board.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || drag) return;
  suppressBoardClick = false;
  const token = event.target.closest('.token.legal');
  const data = token && draggable.get(token);
  if (!data?.choices.length) return;
  drag = { ...data, token, pointer: event.pointerId, x: event.clientX, y: event.clientY, touch: event.pointerType !== 'mouse' };
  token.setPointerCapture(event.pointerId);
  if (drag.touch) drag.timer = setTimeout(() => beginDrag(event), 240);
});
board.addEventListener('pointermove', event => {
  if (drag?.pointer !== event.pointerId) return;
  if (!drag.ghost) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < (drag.touch ? 10 : 5)) return;
    if (drag.touch) return cancelDrag();
    beginDrag(event);
  }
  positionGhost(event);
});
function finishDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  const { ghost, token, pointer, timer } = drag;
  const choices = ghost && event.type === 'pointerup' ? dropChoices(event) : [];
  drag = null;
  clearTimeout(timer);
  if (token.hasPointerCapture(pointer)) token.releasePointerCapture(pointer);
  suppressBoardClick = Boolean(ghost) || event.type !== 'pointerup';
  ghost?.remove();
  token.classList.remove('drag-source');
  for (const tile of tiles.values()) tile.classList.remove('drop-hover');
  showTargets();
  if (choices.length) choose(choices);
  else if (ghost && event.type === 'pointerup') setError('Фишка возвращена. Выберите подсвеченную клетку.');
}
function cancelDrag() {
  selectedPiece = undefined;
  if (drag) finishDrag({ pointerId: drag.pointer, type: 'pointercancel' });
  else showTargets();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) board.addEventListener(type, finishDrag);
board.addEventListener('contextmenu', event => { if (event.target.closest('.token.legal')) event.preventDefault(); });
window.addEventListener('resize', cancelDrag);
document.addEventListener('visibilitychange', () => { if (document.hidden) cancelDrag(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') cancelDrag(); });
board.addEventListener('click', event => {
  if (!suppressBoardClick || event.detail === 0) return;
  suppressBoardClick = false;
  event.stopPropagation();
}, true);
function setError(message) {
  error = message;
  const feedback = $('.error', panel);
  if (feedback) feedback.textContent = message;
}
function button(label, css, handler, disabled = false) {
  const el = make('button', css, label);
  el.type = 'button';
  el.disabled = disabled;
  el.onclick = handler;
  return el;
}
function landing() {
  panel.replaceChildren($('#landing').content.cloneNode(true));
  const name = $('#name');
  name.value = storage.get('parchesi-name') ?? '';
  if (invite && /^[a-z0-9]{5}$/i.test(invite)) {
    $('#join-fields').hidden = false;
    $('#code').value = invite.toUpperCase();
    $('#join').className = 'primary';
    $('#create').className = 'secondary';
  }
  $('#entry').addEventListener('click', event => {
    const trigger = event.target.closest('button');
    if (!trigger) return;
    if (trigger.value === 'join' && $('#join-fields').hidden) {
      event.preventDefault();
      $('#join-fields').hidden = false;
      $('#training-fields').hidden = true;
      $('#code').focus();
    }
    if (trigger.value === 'training') {
      event.preventDefault();
      $('#training-fields').hidden = !$('#training-fields').hidden;
      $('#join-fields').hidden = true;
      if (!$('#training-fields').hidden) $('#local-mode').focus();
    }
  });
  const setupLocal = () => {
    $('#local-names').hidden = $('#local-mode').value !== 'people';
    for (let i = 1; i < 4; i++) $('#local-name-' + i).hidden = i >= Number($('#bot-count').value);
  };
  $('#local-mode').onchange = $('#bot-count').onchange = setupLocal;
  setupLocal();
  $('#entry').onsubmit = async event => {
    event.preventDefault();
    if (pending) return;
    const entered = name.value.trim();
    const type = document.activeElement.id === 'code' ? 'join' : event.submitter?.value ?? 'create';
    if (!entered) return setError('Введите имя игрока.');
    storage.set('parchesi-name', entered);
    if (type === 'local') {
      const players = [{ seat: Number($('#seat-color').value || 0), name: entered }];
      hotseat = $('#local-mode').value === 'people';
      for (let i = 1; i < Number($('#bot-count').value); i++) {
        players.push({ seat: (players[0].seat + i) % 4, name: hotseat ? $('#local-name-' + i).value.trim() || 'Игрок ' + (i + 1) : 'Бот ' + i, bot: !hotseat });
      }
      randomFirst = $('#local-random').checked;
      local = true;
      session = { seat: players[0].seat };
      state = { players, game: newLocalGame(players) };
      return render();
    }
    const code = $('#code').value.trim().toUpperCase();
    if (type === 'join' && !/^[A-Z0-9]{5}$/.test(code)) return setError('Введите код из пяти латинских букв или цифр.');
    pending = true;
    setError('Подключение к серверу…');
    try {
      const response = await api({ type, name: entered, code, seat: $('#seat-color').value === '' ? undefined : Number($('#seat-color').value) });
      session = { token: response.token, seat: response.seat, code: response.state.code };
      storage.set('parchesi-session', JSON.stringify(session));
      state = response.state;
      listen();
      setError('');
      render();
    } catch (e) { setError(e.message); }
    finally { pending = false; }
  };
}
function people(card, game) {
  const list = make('div', 'people');
  const seats = game ? state.players.map(p => p.seat).sort() : [0, 1, 2, 3];
  for (const seat of seats) {
    const color = colors[seat];
    const p = state.players.find(player => player.seat === seat);
    const current = game && game.phase !== 'won' && actor(game).seat === seat;
    const row = make('div', 'person ' + color.css + (current ? ' active' : ''));
    row.append(make('span', 'mark', color.symbol), make('strong', 'person-name', p ? p.name + (!hotseat && seat === session.seat ? ' (вы)' : '') : 'Свободное место'));
    const status = !p ? color.name : p.bot ? current ? 'Бот · ходит' : 'Бот' : !local && !p.connected ? 'Нет связи' : game ? current ? 'Ходит' : '' : p.ready ? 'Готов' : 'Ожидает';
    if (status) row.append(make('small', '', status));
    if (game) {
      row.append(make('small', '', 'Хата ' + game.players.find(player => player.seat === seat).pieces.filter(inHomeRow).length + '/6'));
      const captives = game.players.flatMap(player => player.captors.flatMap((captor, piece) => captor === seat ? [{ player, piece }] : []));
      if (captives.length) {
        const captured = make('div', 'captives', 'В плену: ');
        for (const { player, piece } of captives) {
          const color = colors[player.seat];
          const mark = make('span', color.css, color.symbol + (piece + 1));
          mark.title = player.name + ', фишка ' + (piece + 1);
          captured.append(mark);
        }
        row.append(captured);
      }
    }
    if (!game && p?.bot && state.host === session.seat) {
      const remove = button('×', 'icon', () => command('removeBot', { seat }));
      remove.setAttribute('aria-label', 'Убрать бота ' + p.name);
      row.append(remove);
    }
    list.append(row);
  }
  card.append(list);
}
function lobby(card) {
  const you = state.players.find(p => p.seat === session.seat);
  const host = state.host === session.seat;
  card.append(make('h2', '', 'Комната'), make('p', '', 'Пригласите друзей, чтобы начать партию.'));
  const info = make('div', 'row room-info');
  const copy = button(copied ? 'Скопировано' : 'Копировать ссылку', 'secondary room-link', async () => {
    try {
      const url = new URL('/', location.href);
      url.searchParams.set('room', state.code);
      if (window.isSecureContext && navigator.clipboard) await navigator.clipboard.writeText(url.href);
      else {
        const input = make('textarea');
        input.value = url.href;
        info.append(input);
        input.select();
        const ok = document.execCommand('copy');
        input.remove();
        if (!ok) throw Error();
      }
      copied = true;
      copy.textContent = 'Скопировано';
    } catch { setError('Не удалось скопировать. Отправьте друзьям код комнаты.'); }
  });
  copy.style.width = 'auto';
  info.append(make('strong', 'room-code', state.code), copy);
  const link = make('a', 'invite-url');
  const url = new URL('/', location.href);
  url.searchParams.set('room', state.code);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = url.href;
  card.append(info, link);
  people(card);
  const settings = make('div', 'room-settings');
  const label = make('label', '', 'Время хода');
  label.htmlFor = 'timer-settings';
  const select = make('select');
  select.id = 'timer-settings';
  for (const seconds of rules.timers) {
    const opt = make('option', '', seconds ? seconds + ' сек.' : 'Без таймера');
    opt.value = seconds;
    select.append(opt);
  }
  select.value = state.seconds;
  select.disabled = !host || !connected;
  select.onchange = () => command('settings', { seconds: Number(select.value), randomFirst: first.checked });
  settings.append(label, select);
  const first = make('input');
  first.type = 'checkbox';
  first.checked = state.randomFirst;
  first.disabled = !host || !connected;
  first.onchange = select.onchange;
  const firstLabel = make('label', 'check', 'Случайный первый игрок');
  firstLabel.prepend(first);
  settings.append(firstLabel);
  card.append(settings);
  const actions = make('div', 'actions');
  if (host) {
    const ready = state.players.length >= 2 && state.players.every(p => p.ready && p.connected);
    actions.append(button('Начать партию', 'primary', () => command('start'), !ready || !connected),
      button('＋ Добавить бота', 'secondary', () => command('bot'), state.players.length >= 4 || !connected));
  } else actions.append(button(you?.ready ? 'Отменить готовность' : 'Я готов', 'primary', () => command('ready', { ready: !you?.ready }), !connected));
  actions.append(button('Как играть', 'secondary', openRules), button('Выйти из комнаты', 'quiet', leave));
  card.append(actions);
}
function gamePanel(card, game, moves, myTurn) {
  const current = actor(game);
  const title = game.phase === 'won' ? 'Победитель · ' + game.players.find(p => p.seat === game.winner).name : myTurn && !hotseat ? 'Ваш ход' : 'Ходит ' + current.name;
  card.append(make('h2', '', title));
  const losers = lostSeats(game);
  if (hotseat && losers.length) {
    for (const player of game.players.filter(p => losers.includes(p.seat))) {
      const result = make('div', 'loss-result', player.name);
      result.append(make('strong', '', 'Вы мандавошка'));
      card.append(result);
    }
  } else if (losers.includes(session.seat)) {
    const result = make('strong', 'loss-result', 'Вы мандавошка');
    result.setAttribute('role', 'alert');
    card.append(result);
  }
  const line = make('div', 'row');
  const pair = make('div', 'dice-pair');
  const remaining = [...game.remaining];
  for (const value of game.dice.length ? game.dice : [0, 0]) {
    const die = make('span', 'die', dice[value]);
    const index = remaining.indexOf(value);
    if (index !== -1) remaining.splice(index, 1);
    die.classList.toggle('spent', value > 0 && index === -1);
    die.setAttribute('aria-label', value ? 'На кубике ' + value : 'Кубик ещё не брошен');
    if (paintedSerial !== game.serial && game.history[0]?.includes(' бросает кубики')) die.classList.add('rolling');
    pair.append(die);
  }
  if (paintedGame && paintedSerial !== game.serial && pair.querySelector('.rolling')) tone(320);
  const timer = make('span', 'clock');
  line.append(pair, timer);
  card.append(line);
  const event = make('p', 'event', game.compensation !== null ? current.name + ' получает ход на 6 клеток за выкуп.' : game.event);
  event.setAttribute('aria-live', 'polite');
  card.append(event);
  if (game.phase !== 'won') {
    card.append(button('Бросить кубики', 'primary', () => command('roll'), !myTurn || game.phase !== 'roll' || (!local && !connected)));
    if (moves.length) {
      const shortcuts = make('div', 'moves');
      const labels = { charge: 'зарядить', enter: 'выход', ransom: 'выкупить за 6', straight: 'напрямик', diagonal: 'по диагонали', exit: 'на дорожку', center: 'в центр', centerStep: 'вдоль центра', finalEntry: 'войти на финиш', finalWalk: 'по финишу', shelter: 'спрятаться бесплатно', shelterExit: 'из домика' };
      for (const move of moves) {
        let detail = labels[move.kind] ?? 'ход';
        if (['diagonal', 'straight', 'center', 'centerStep'].includes(move.kind)) {
          const [row, col] = coordinates(current.seat, move.to);
          const directions = { '6,6': 'слева сверху', '6,7': 'сверху', '6,8': 'справа сверху', '7,8': 'справа', '8,8': 'справа снизу', '8,7': 'снизу', '8,6': 'слева снизу', '7,6': 'слева' };
          detail += ' · ' + directions[[row, col]];
        }
        const action = button('Фишка ' + (move.piece + 1) + ' · ' + (move.die ?? 'без кубика') + ' · ' + detail, 'secondary', () => command('move', { id: move.id }));
        action.dataset.piece = move.piece;
        action.dataset.move = move.id;
        shortcuts.append(action);
      }
      card.append(shortcuts);
      if (myTurn && canPass(game, moves)) card.append(button('Остаться на дорожке', 'secondary', () => command('pass')));
    }
  } else if (paintedGame?.phase !== 'won' && paintedSerial !== game.serial) {
    card.classList.add('win');
    tone(660);
  }
  people(card, game);
  const details = make('details');
  details.open = $('details', panel)?.open ?? false;
  details.append(make('summary', 'quiet', 'История ходов'));
  const list = make('ol', 'history');
  game.history.forEach(item => list.append(make('li', '', item)));
  details.append(list);
  card.append(details);
  const actions = make('div', 'row');
  if (game.phase === 'won' && (local || state.host === session.seat)) {
    actions.append(button('Новая партия', 'primary', () => command('restart')));
  }
  actions.append(button('Правила', 'quiet', openRules), button(game.phase === 'won' ? 'В главное меню' : 'Выйти', 'quiet', () => {
    if (game.phase === 'won') return leave();
    $('#exit-dialog p').textContent = local ? 'Текущая локальная партия завершится.' : 'Вашими фишками продолжит управлять бот.';
    $('#exit-dialog').returnValue = '';
    $('#exit-dialog').showModal();
  }));
  card.append(actions);
}
function render() {
  cancelDrag();
  if ($('#choice-dialog').open) $('#choice-dialog').close();
  const game = state?.game;
  const active = game ? actor(game).seat : undefined;
  const myTurn = game?.phase !== 'won' && (hotseat || active === session?.seat);
  const turnMoves = game ? (local ? options(game) : state.moves) : [];
  const moves = myTurn && (local || connected) ? turnMoves : [];
  $('#intro').hidden = Boolean(state);
  $('#layout').classList.toggle('playing', Boolean(game));
  const status = $('#status');
  status.className = 'status' + (local || connected ? ' good' : state ? ' warn' : '');
  const label = !state ? 'Предпросмотр' : local ? (hotseat ? 'За одним устройством' : 'Тренировка · локально') : connected ? 'Подключено' : 'Переподключение…';
  status.replaceChildren(make('i'), document.createTextNode(label));
  drawBoard(game, moves);
  if (!state) landing();
  else {
    const card = make('div', 'play-card control-card');
    if (game) gamePanel(card, game, moves, myTurn);
    else lobby(card);
    const feedback = make('p', 'error', error);
    feedback.setAttribute('role', 'alert');
    card.append(feedback);
    panel.replaceChildren(card);
  }
  paintedSerial = game?.serial;
  paintedGame = game ? { phase: game.phase } : null;
  updateTimer();
}
function updateTimer() {
  const el = $('.clock');
  if (!el || !state?.game) return;
  el.textContent = state.game.phase === 'won' || state.game.deadline === null ? '' : Math.max(0, Math.ceil((state.game.deadline - Date.now()) / 1000)) + ' сек.';
}
async function api(data) {
  let response, result;
  try {
    response = await fetch('/api/room', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      signal: AbortSignal.timeout(6000),
    });
    result = await response.json();
  } catch { throw new Error('Сервер недоступен. Попробуйте снова или сыграйте локально.'); }
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
function listen() {
  connected = false;
  source?.close();
  const events = new EventSource('/api/events?' + new URLSearchParams({ code: session.code, token: session.token }));
  source = events;
  events.onmessage = event => {
    if (events !== source) return;
    connected = true;
    state = JSON.parse(event.data);
    render();
  };
  events.onerror = async () => {
    if (events !== source) return;
    connected = false;
    render();
    if (events.readyState === EventSource.CLOSED) {
      try { await api({ ...session, type: 'resume' }); }
      catch (e) {
        if ([401, 404].includes(e.status) && events === source) {
          reset();
          setError(e.message);
          return;
        }
      }
      setTimeout(() => { if (events === source) listen(); }, 1800);
    }
  };
}
async function command(type, args = {}) {
  if (local) {
    if (type === 'restart' && state.game.phase === 'won') {
      state.game = newLocalGame(state.players);
      return render();
    }
    if (!hotseat && actor(state.game).seat !== session.seat) return;
    if (state.game.deadline !== null && Date.now() >= state.game.deadline) return;
    setError('');
    if (act(state.game, { type, ...args }, localRoll)) {
      botAt = Date.now() + 750;
      render();
    } else setError('Это действие уже недоступно. Выберите подсвеченный ход.');
    return;
  }
  if (!connected || pending) return;
  pending = true;
  setError('');
  try { await api({ ...session, type, serial: state.game?.serial, ...args }); }
  catch (e) { setError(e.message); }
  finally { pending = false; }
}
function newLocalGame(players) {
  return startGame([...players].sort((a,b) => a.seat - b.seat), 0, Date.now(), randomFirst ? Math.floor(Math.random() * players.length) : 0);
}
function localRoll() { return Math.floor(Math.random() * 6) + 1; }
setInterval(() => {
  updateTimer();
  const game = state?.game;
  if (!local || !game || game.phase === 'won') return;
  const now = Date.now();
  const action = game.deadline !== null && now >= game.deadline ? { type: 'timeout' }
    : now >= botAt && actor(game).bot ? botAction(game) : null;
  if (action && act(game, action, localRoll, now)) {
    botAt = now + 750;
    render();
  }
}, 200);
function reset() {
  source?.close();
  source = session = state = null;
  connected = local = hotseat = copied = false;
  error = '';
  storage.set('parchesi-session', null);
  invite = null;
  history.replaceState(null, '', '/');
  render();
}
async function leave() {
  if (!local && session) {
    try { await api({ ...session, type: 'leave' }); }
    catch (e) {
      if (![401, 404].includes(e.status) && connected) return setError(e.message);
    }
  }
  reset();
}
function openRules() { $('#rules-dialog').showModal(); }
function tone(frequency) {
  if (!sound || !audio || audio.state !== 'running') return;
  const wave = audio.createOscillator(), gain = audio.createGain();
  wave.frequency.value = frequency;
  gain.gain.setValueAtTime(.075, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .19);
  wave.connect(gain).connect(audio.destination);
  wave.start();
  wave.stop(audio.currentTime + .2);
}
$('#sound').onclick = async () => {
  sound = !sound;
  if (sound) {
    audio ??= new AudioContext();
    await audio.resume();
    tone(440);
  }
  $('#sound').textContent = sound ? '♫' : '♩';
  $('#sound').setAttribute('aria-label', sound ? 'Звук включён' : 'Звук выключен');
  $('#sound').setAttribute('aria-pressed', String(sound));
};
document.querySelectorAll('[data-rules]').forEach(el => el.onclick = openRules);
$('#exit-dialog').addEventListener('close', event => { if (event.target.returnValue === 'leave') leave(); });
$('#home').onclick = event => {
  if (!state) return;
  event.preventDefault();
  if (state.game?.phase === 'won' || !state.game) leave();
  else {
    $('#exit-dialog p').textContent = local ? 'Текущая локальная партия завершится.' : 'Вашими фишками продолжит управлять бот.';
    $('#exit-dialog').returnValue = '';
    $('#exit-dialog').showModal();
  }
};
buildBoard();
render();
async function restore() {
  try {
    const saved = JSON.parse(storage.get('parchesi-session') ?? 'null');
    if (!saved || (invite && invite.toUpperCase() !== saved.code)) return;
    pending = true;
    const response = await api({ ...saved, type: 'resume' });
    session = saved;
    state = response.state;
    listen();
    render();
  } catch (e) {
    if ([401, 404].includes(e.status)) storage.set('parchesi-session', null);
    setError(e.message);
  } finally { pending = false; }
}
restore();
