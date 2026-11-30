import test from 'node:test';
import assert from 'node:assert/strict';
import { act, actor, botAction, canPass, colors, coordinates, entrances, globalCell, lanes, lostSeats, options, pieceStatus, rules, shelters, startGame, track } from './public/rules.mjs';

const {home, ready, prisoner} = pieceStatus;
const players = colors.map(({name}, seat) => ({name, seat}));
const setup = (a = [], b = [], count = 2) => {
  const game = startGame(players.slice(0,count), 0);
  a.forEach((pos,i) => game.players[0].pieces[i] = pos);
  b.forEach((pos,i) => game.players[1].pieces[i] = pos);
  return game;
};
function roll(game, ...values) { assert.ok(act(game, {type:'roll'}, () => values.shift())); }
function move(game, piece, kind, die) {
  const m = options(game).find(m => m.piece === piece && m.kind === kind && m.die === die);
  assert.ok(m, JSON.stringify({piece,kind,die,options:options(game)}));
  assert.ok(act(game, {type:'move',id:m.id}, () => 1));
  return m;
}
const pass = game => assert.ok(act(game,{type:'pass'},() => 1));
const gate = (seat, r, c) => track.findIndex((point,i) => String(coordinates(seat,i)) === String([r,c]));
const point = (game, p = 0, i = 0) => coordinates(game.players[p].seat,game.players[p].pieces[i]);
const {entrance, exit, cell} = shelters[2];
const save = gate(0, ...entrance);
const enemyAt = (pos) => (pos + 42) % 56;

test('1. У каждого игрока шесть незаряженных фишек', () => {
  assert.ok(setup([],[],4).players.every(p => p.pieces.length === 6 && p.pieces.every(x => x === home)));
});
test('2. Зарядка расходует одну шестёрку, готовая фишка вне поля', () => {
  const g = setup(); roll(g,6,6);
  move(g,0,'charge',6);
  assert.deepEqual(g.remaining,[6]);
  assert.equal(g.players[0].pieces[0],ready);
});
test('3. Выход по всем значениям и цветам', () => {
  for (let seat = 0; seat < 4; seat++) for (let value = 1; value <= 6; value++) {
    const g = setup([],[],4);
    g.turn = seat; g.players[seat].pieces[0] = ready;
    roll(g,value,value);
    const m = move(g,0,'enter',value);
    assert.equal(m.to,value-1);
    assert.deepEqual(m.path, Array.from({length:value},(_,i) => track[globalCell(seat,i)]));
  }
});
test('4. Зарядка и выход одной фишкой за 6+2', () => {
  const g = setup(); roll(g,6,2); move(g,0,'charge',6); move(g,0,'enter',2);
  assert.deepEqual(point(g),[6,13]); assert.equal(g.turn,1);
});
test('5. Своя фишка на старте блокирует выход на 1–6', () => {
  for (let die = 1; die <= 6; die++) {
    const g = setup([ready,0]); roll(g,die,die);
    assert.ok(!options(g).some(m => m.kind === 'enter'));
  }
});
test('6–7. Врага на старте можно взять за 1 только готовой фишкой', () => {
  for (let die = 1; die <= 6; die++) for (const state of [ready,home]) {
    const g = setup([state],[enemyAt(0)]); roll(g,die,die);
    assert.equal(options(g).some(m => m.kind === 'enter' && m.capture),die === 1 && state === ready);
  }
  const g = setup([],[enemyAt(0)]); roll(g,6,1); move(g,1,'charge',6);
  assert.ok(move(g,1,'enter',1).capture);
});
test('8. Кольцо из 56 уникальных соседних клеток и Хата с выходом к краю для каждой стороны', () => {
  assert.equal(track.length,56); assert.equal(new Set(track.map(String)).size,56);
  assert.deepEqual([track[0],track[6],track[20],track[34],track[48],track[55]],
    [[6,14],[6,8],[6,6],[8,6],[8,8],[7,14]]);
  assert.deepEqual(lanes[0],[[7,14],[7,13],[7,12],[7,11],[7,10],[7,9]]);
  assert.equal(new Set(track.concat(lanes.flat()).map(String)).size,76);
  for (let seat = 0; seat < 4; seat++) {
    const path = Array.from({length:rules.finish + 1},(_,i) => coordinates(seat,i));
    for (let i=1;i<path.length;i++) assert.equal(Math.abs(path[i][0]-path[i-1][0])+Math.abs(path[i][1]-path[i-1][1]),1);
  }
});
test('9. Промежуточные клетки выхода и движения блокируют свои и чужие фишки', () => {
  for (const g of [setup([ready,1]),setup([ready],[enemyAt(1)]),setup([10,12]),setup([25],[enemyAt(26)])]) {
    roll(g,4,4); assert.ok(!options(g).some(m => m.piece === 0));
  }
});
test('10. 6+6 даёт два отрезка, препятствие на седьмом ограничивает второй', () => {
  for (const blocked of [false,true]) {
    const g = setup([0],blocked ? [enemyAt(7)] : []); roll(g,6,6);
    assert.equal(move(g,0,'walk',6).to,6);
    if (blocked) assert.ok(!options(g).some(m => m.piece === 0));
    else assert.equal(move(g,0,'walk',6).to,12);
  }
});
test('11–12. Плен сохраняет владельца, цвет и номер, а захватившая фишка останавливается', () => {
  for (const origin of [ready,5]) {
    const target = origin === ready ? 0 : 6;
    const g = setup([origin,20],[home,enemyAt(target)]); roll(g,1,2);
    move(g,0,origin === ready ? 'enter' : 'walk',1);
    assert.deepEqual(g.players[1].pieces.slice(0,2),[home,prisoner]);
    assert.equal(g.players[1].captors[1],0); assert.equal(g.players[1].seat,1);
    assert.ok(!options(g).some(m => m.piece === 0));
    move(g,1,'walk',2);
  }
});
test('13. Дополнительный бросок после дубля снимает остановку', () => {
  const g = setup([ready],[enemyAt(0)]); roll(g,1,1); move(g,0,'enter',1);
  assert.equal(g.turn,0); assert.equal(g.phase,'roll'); assert.deepEqual(g.stopped,[]);
  roll(g,2,3); move(g,0,'walk',2);
});
test('14–16. Выкуп и зарядка за 6+6, затем компенсационный ход или выход', () => {
  for (const pos of [ready,10]) {
    const g = setup([prisoner],[pos]); g.players[0].captors[0]=1;
    roll(g,6,6); move(g,0,'ransom',6);
    assert.equal(g.players[0].pieces[0],home); assert.equal(actor(g).seat,0);
    move(g,0,'charge',6); assert.equal(actor(g).seat,1);
    assert.equal(options(g).length,1);
    const m = move(g,0,pos === ready ? 'enter' : 'walk',6);
    assert.equal(m.to,pos === ready ? 5 : 16);
    assert.equal(actor(g).seat,0); assert.equal(g.phase,'roll');
  }
});
test('17. Бесплатный выкуп, если компенсация невозможна', () => {
  const g = setup(Array(6).fill(prisoner)); g.players[0].captors.fill(1);
  roll(g,6,2); move(g,0,'ransom',6);
  assert.equal(g.phase,'roll'); assert.equal(g.compensation,null);
  assert.ok(g.history.some(x => x.includes('бесплатный выкуп')));
});
test('18. Добровольный сейв после последнего кубика, в том числе после захвата', () => {
  const g = setup([save-1],[enemyAt(save)]); roll(g,1,1); move(g,0,'walk',1);
  assert.ok(canPass(g)); assert.equal(g.phase,'move');
  const skipped = structuredClone(g); pass(skipped); assert.deepEqual(point(skipped),entrance);
  move(g,0,'shelter',null); assert.deepEqual(point(g),cell); assert.equal(g.phase,'roll');
});
test('19. Занятая клетка перед сейвом блокирует диагональный выход', () => {
  const g = setup([save-1],[enemyAt(save)]); roll(g,1,1); move(g,0,'walk',1); move(g,0,'shelter',null);
  g.players[1].pieces[0] = enemyAt(save);
  roll(g,1,4); assert.equal(g.phase,'roll'); assert.deepEqual(point(g),cell);
});
test('20. Первый шаг из сейва диагональный, оставшиеся по личному маршруту', () => {
  for (const die of [1,4]) {
    const g = setup([save-1],[enemyAt(save)]); roll(g,1,1); move(g,0,'walk',1); move(g,0,'shelter',null);
    roll(g,die,die); const m = move(g,0,'shelterExit',die);
    assert.deepEqual(m.path[0],exit); assert.equal(m.to,save+die);
    assert.equal(m.path.length,die);
  }
});
test('21–22. Прямой срез за 1, диагональный за 3, обычный путь и два прямых среза', () => {
  const g = setup([6]); roll(g,1,1);
  assert.ok(options(g).some(m => m.kind === 'walk'));
  assert.equal(move(g,0,'straight',1).to,20); assert.equal(move(g,0,'straight',1).to,34);
  const h = setup([6]); roll(h,3,3);
  assert.ok(options(h).some(m => m.kind === 'walk'));
  assert.equal(move(h,0,'diagonal',3).to,34);
});
test('23–25. Срез не возвращает на пройденный участок ни у одной стороны', () => {
  for (let seat=0;seat<4;seat++) {
    const g = setup([],[],4); g.turn=seat; g.players[seat].pieces[0]=6;
    roll(g,3,3); move(g,0,'diagonal',3);
    assert.ok(!options(g).some(m => m.kind === 'diagonal'));
    assert.equal(move(g,0,'walk',3).to,37);
    const h = setup([],[],4); h.turn=seat; h.players[seat].pieces[0]=48;
    roll(h,1,3); assert.ok(options(h).every(m => ['walk','finalEntry'].includes(m.kind)));
  }
});
test('26. Заблокированная Хата не позволяет начать второй круг', () => {
  for (let seat=0;seat<4;seat++) {
    const g = setup([],[],4); g.turn=seat; g.players[seat].pieces.splice(0,2,rules.laneAt - 1,rules.laneAt);
    roll(g,1,1); assert.ok(!options(g).some(m => m.piece === 0));
  }
});
test('27. Точный вход на первую позицию и дальнейшее движение', () => {
  const g = setup([rules.laneAt - 4]); roll(g,4,4); move(g,0,'finalEntry',4);
  assert.deepEqual(point(g),[7,13]); move(g,0,'finalWalk',4); assert.deepEqual(point(g),[7,9]);
});
test('28. Занятая Хата блокирует остановку, перескок и перелёт', () => {
  const g = setup([rules.finish-1,rules.finish-3,rules.laneAt]); roll(g,2,3);
  assert.ok(!options(g).some(m => m.piece === 0 || m.piece === 2));
});
test('29. Пять фишек внутри и остановка шестой на входе дают немедленную победу', () => {
  for (let seat = 0; seat < 4; seat++) {
    const g = setup([],[],4);
    g.turn = seat;
    g.players[seat].pieces = [60,56,58,57,59,54];
    roll(g,1,1);
    assert.equal(g.winner,null);
    assert.deepEqual(lostSeats(g),[]);
    move(g,5,'walk',1);
    assert.deepEqual(point(g,seat,5),entrances[seat]);
    assert.deepEqual(g.players[seat].pieces.map(pos=>coordinates(seat,pos)).sort(), [...lanes[seat]].sort());
    assert.equal(g.winner,seat);
    assert.equal(g.phase,'won');
    assert.deepEqual(lostSeats(g), [0,1,2,3].filter(other => other !== seat));
    assert.deepEqual(g.lastMove, {seat, piece:5, path:[entrances[seat]]});
  }
});
test('30. Разыгрывается порядок, позволяющий использовать оба кубика', () => {
  const g = setup([rules.finish-2]); roll(g,2,6);
  // Uncharged pieces can take the 6; both orders are possible.
  assert.ok(options(g).some(m=>m.kind==='charge'));
  const h = setup(); roll(h,6,2); assert.ok(options(h).every(m => m.kind === 'charge'));
  const q = setup([6],[enemyAt(7)]); roll(q,2,1);
  assert.deepEqual(options(q).map(m=>m.kind),['straight']);
  move(q,0,'straight',1); move(q,0,'walk',2);
});
test('31. Если доступны только одиночные значения, выбор остаётся у игрока', () => {
  const g = setup([rules.finish-2]); roll(g,1,2);
  assert.deepEqual(new Set(options(g).map(m=>m.die)),new Set([1,2]));
});
test('Очередь из двух компенсаций сохраняет порядок и возвращает дубль', () => {
  const g = setup([prisoner,prisoner],[ready],3); g.players[2].pieces[0]=ready;
  g.players[0].captors.splice(0,2,2,1);
  roll(g,6,6); move(g,0,'ransom',6); move(g,1,'ransom',6);
  assert.equal(actor(g).seat,2); move(g,0,'enter',6);
  assert.equal(actor(g).seat,1); move(g,0,'enter',6);
  assert.equal(actor(g).seat,0); assert.equal(g.phase,'roll');
});
test('Прямой срез за 1 свободен возле прежнего конца каждой Хаты', () => {
  for (let seat = 0; seat < 4; seat++) {
    const g = setup([],[],4);
    g.turn = seat;
    g.players[seat].pieces[0] = 20;
    g.players[(seat+2)%4].pieces[0] = rules.finish;
    roll(g,1,1);
    assert.equal(move(g,0,'straight',1).to,34);
  }
});
test('На всех четырёх лучах фишка проходит по краю через вход и поворачивает внутрь', () => {
  assert.deepEqual(entrances, [[7,14],[0,7],[7,0],[14,7]]);
  for (let seat=0; seat<4; seat++) {
    const g = setup([],[],4);
    g.turn = seat;
    g.players[seat].pieces[0] = 53;
    roll(g,3,3);
    const m = move(g,0,'finalEntry',3);
    assert.deepEqual(m.path,[track[globalCell(seat,54)], entrances[seat], lanes[seat][1]]);
    assert.deepEqual(g.lastMove.path,m.path);
  }
});
test('Общий вход: до препятствия можно дойти, на нём срубить, а пройти через него можно только свободным', () => {
  for (let homeSeat = 0; homeSeat < 4; homeSeat++) {
    const seat = (homeSeat + 1) % 4;
    const crossing = gate(seat, ...entrances[homeSeat]);
    for (const die of [2,3,4]) for (const occupied of [false,true]) {
      const g = setup([],[],4);
      g.turn = seat;
      g.players[seat].pieces[0] = crossing - 3;
      if (occupied) g.players[homeSeat].pieces[0] = rules.laneAt - 1;
      roll(g,die,die);
      if (occupied && die === 4) {
        assert.deepEqual(options(g), []);
        assert.equal(act(g, {type:'move',id:[die,0,'walk',crossing+1].join(':')}, () => 1), false);
        assert.equal(g.players[seat].pieces[0], crossing - 3);
        assert.equal(g.lastMove, null);
        continue;
      }
      const m = move(g,0,'walk',die);
      assert.equal(m.to, crossing - 3 + die);
      assert.equal(Boolean(m.capture), occupied && die === 3);
      if (occupied) assert.equal(g.players[homeSeat].pieces[0], die === 3 ? prisoner : rules.laneAt - 1);
    }
  }
});
test('Занятый вход блокирует поворот внутрь, точное срубание на входе даёт победу', () => {
  for (let seat = 0; seat < 4; seat++) {
    const enemy = (seat + 1) % 4;
    const crossing = gate(enemy, ...entrances[seat]);
    const blocked = setup([],[],4);
    blocked.turn = seat;
    blocked.players[seat].pieces[0] = rules.laneAt - 4;
    blocked.players[enemy].pieces[0] = crossing;
    roll(blocked,4,4);
    assert.deepEqual(options(blocked), []);
    assert.equal(act(blocked, {type:'move',id:'4:0:finalEntry:' + rules.laneAt}, () => 1), false);
    assert.equal(blocked.lastMove, null);

    const win = setup([],[],4);
    win.turn = seat;
    win.players[seat].pieces = [56,57,58,59,60,rules.laneAt - 4];
    win.players[enemy].pieces[0] = crossing;
    roll(win,3,4);
    assert.equal(win.winner,null);
    assert.ok(options(win).every(m => m.die !== 4));
    const winningMove = move(win,5,'walk',3);
    assert.deepEqual(winningMove.capture, {seat:enemy,piece:0});
    assert.equal(win.players[enemy].pieces[0],prisoner);
    assert.deepEqual(point(win,seat,5),entrances[seat]);
    assert.equal(win.winner,seat);
    assert.equal(win.phase,'won');
  }
});
test('Свободный проход из сейва позволяет захватить на диагональной цели', () => {
  const g = setup([save-1],[enemyAt(save)]); roll(g,1,1); move(g,0,'walk',1); move(g,0,'shelter',null);
  g.players[1].pieces[0]=enemyAt(save+1);
  roll(g,1,1); assert.ok(move(g,0,'shelterExit',1).capture);
});
test('Полные партии для 2, 3 и 4 игроков с контролем уникальности клеток', () => {
  for (const n of [2,3,4]) {
    let seed=n;
    const rng = () => { seed = (Math.imul(seed,1664525)+1013904223) >>> 0; return 1+(seed>>>16)%6; };
    const g = setup([],[],n);
    for(let i=0;i<40000 && g.phase!=='won';i++) {
      assert.ok(act(g,botAction(g),rng));
      const points = g.players.flatMap(p => p.pieces.filter(pos=>pos>=0).map(pos=>String(coordinates(p.seat,pos))));
      assert.equal(new Set(points).size,points.length);
    }
    assert.equal(g.phase,'won');
  }
});
