// Station order and numbering: Tokyo Metro's nine official line pages, verified 2026-11-29.
// Minutes below are deliberately approximate local-train planning weights, NOT timetable data.
export const LINES = {
  G: { name: '銀座線', color: '#F39700' },
  M: { name: '丸ノ内線', color: '#E60012' },
  H: { name: '日比谷線', color: '#9CAEB7' },
  T: { name: '東西線', color: '#00A7DB' },
  C: { name: '千代田線', color: '#009944' },
  Y: { name: '有楽町線', color: '#D7C447' },
  Z: { name: '半蔵門線', color: '#9B7CB6' },
  N: { name: '南北線', color: '#00ADA9' },
  F: { name: '副都心線', color: '#BB641D' }
};
export const WAIT_MINUTES = 3;
const range = (prefix, count, start = 1) => Array.from({ length: count }, (_, i) => prefix + String(start + i).padStart(2, '0'));
const definitions = [
  ['G', 'G', range('G', 19), [2,2,2,2,2,2,2,2,1,2,1,2,2,1,2,2,2,2]],
  ['M', 'M', range('M', 25), [3,2,2,2,2,2,2,1,2,2,2,3,2,2,2,2,2,2,2,2,2,3,3,3]],
  // Through trains Honancho–Ikebukuro. For Ogikubo–Honancho a train change is required.
  ['Mb', 'M', [...range('Mb', 3, 3), ...range('M', 20, 6)], [2,2,2,2,2,1,2,2,2,3,2,2,2,2,2,2,2,2,2,3,3,3]],
  ['H', 'H', range('H', 22), [3,3,3,3,2,2,2,2,1,2,2,1,3,2,2,2,1,2,2,2,3]],
  ['T', 'T', range('T', 23), [3,3,2,3,2,2,2,2,2,1,3,1,2,3,3,2,3,2,2,2,3,3]],
  ['C', 'C', range('C', 20), [2,2,2,3,2,2,2,2,2,1,2,2,2,2,2,3,3,3,4]],
  ['Y', 'Y', range('Y', 24), [4,2,3,2,2,2,2,2,2,2,3,3,2,2,2,2,2,2,1,2,3,2,3]],
  ['Z', 'Z', range('Z', 14), [2,2,3,2,3,1,3,2,3,3,3,2,2]],
  ['N', 'N', range('N', 19), [3,2,3,2,3,2,2,2,2,2,3,2,2,2,2,2,2,2]],
  ['F', 'F', range('F', 16), [4,2,3,2,2,2,2,2,3,2,2,2,3,2,2]]
];
const namedTransfers = [
  ['akasaka-mitsuke', 'nagatacho', 9, false],
  ['tameike-sanno', 'kokkai-gijidomae', 8, false],
  ['ueno-hirokoji', 'naka-okachimachi', 6, true],
  ['awajicho', 'shin-ochanomizu', 7, true],
  ['hibiya', 'yurakucho', 7, true],
  ['ningyocho', 'suitengumae', 8, true],
  ['tsukiji', 'shintomicho', 8, true],
  ['ginza', 'ginza-itchome', 10, true],
  ['toranomon', 'toranomon-hills', 8, true]
];
function transferInfo(stationId, a, b) {
  const pair = [a.line, b.line].sort().join('');
  const outside = (stationId === 'ueno' && pair === 'GH') ||
    (stationId === 'mitsukoshimae' && pair === 'GZ') ||
    (stationId === 'shibuya' && pair === 'FG') ||
    (stationId === 'iidabashi' && pair.includes('T'));
  let walk = 4;
  if (['otemachi', 'ikebukuro', 'iidabashi', 'mitsukoshimae', 'shibuya'].includes(stationId)) walk = 8;
  if (stationId === 'shibuya' && pair === 'FG') walk = 12;
  if (stationId === 'ueno') walk = 6;
  if (stationId === 'omote-sando' && pair === 'GZ') walk = 2;
  const note = ['otemachi', 'ikebukuro', 'shinjuku-sanchome'].includes(stationId) ? '改札内の連絡通路を利用' : '';
  return { walk, outside, note };
}
export function createNetwork(stations) {
  const stationById = new Map(stations.map(s => [s.id, s]));
  const byNumber = new Map(stations.flatMap(s => s.numbers.map(n => [n, s])));
  const nodes = new Map(), atStation = new Map(), graph = new Map(), services = new Map();
  const connect = (a, b, info) => {
    graph.get(a).push({ to: b, ...info });
    graph.get(b).push({ to: a, ...info });
  };
  for (const [id, line, numbers, times] of definitions) {
    if (times.length !== numbers.length - 1) throw new Error(`Invalid travel weights: ${id}`);
    const sequence = numbers.map(n => {
      const s = byNumber.get(n);
      if (!s) throw new Error(`Missing official station ${n}`);
      const key = `${s.id}|${id}`;
      nodes.set(key, { key, stationId: s.id, service: id, line, number: n });
      graph.set(key, []);
      atStation.set(s.id, [...(atStation.get(s.id) || []), key]);
      return key;
    });
    services.set(id, { id, line, sequence });
    sequence.slice(1).forEach((key, i) => connect(sequence[i], key, { type: 'ride', minutes: times[i], service: id, line }));
  }
  for (const [stationId, keys] of atStation) {
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      const a = nodes.get(keys[i]), b = nodes.get(keys[j]);
      const info = transferInfo(stationId, a, b);
      connect(a.key, b.key, { type: 'transfer', ...info, minutes: info.walk + WAIT_MINUTES });
    }
  }
  for (const [from, to, walk, outside] of namedTransfers) {
    for (const a of atStation.get(from)) for (const b of atStation.get(to)) {
      connect(a, b, { type: 'transfer', walk, outside, minutes: walk + WAIT_MINUTES, note: '' });
    }
  }
  return { stations, stationById, nodes, atStation, graph, services };
}
export function findRoute(network, from, to) {
  if (!network.stationById.has(from) || !network.stationById.has(to)) throw new Error('駅データが見つかりません。');
  if (from === to) return { from, to, minutes: 0, transfers: 0, rideMinutes: 0, walkMinutes: 0, waitMinutes: 0, steps: [], edges: [] };
  const distances = new Map(), counts = new Map(), previous = new Map(), visited = new Set();
  // Separate platform and on-train states: walking before boarding or after the last ride
  // must not add a fictional train wait or count as an extra train change.
  for (const key of network.atStation.get(from)) { distances.set(`${key}~0`, 0); counts.set(`${key}~0`, 0); }
  let end;
  while (true) {
    let best, bestTime = Infinity, bestCount = Infinity;
    for (const [key, time] of distances) {
      if (!visited.has(key) && (time < bestTime || (time === bestTime && counts.get(key) < bestCount))) {
        best = key; bestTime = time; bestCount = counts.get(key);
      }
    }
    if (!best) break;
    const nodeKey = best.slice(0, -2), onboard = best.endsWith('~1');
    if (network.nodes.get(nodeKey).stationId === to) { end = best; break; }
    visited.add(best);
    for (const edge of network.graph.get(nodeKey)) {
      const riding = edge.type === 'ride', nextKey = `${edge.to}~${riding ? 1 : 0}`;
      const time = bestTime + (riding ? edge.minutes + (onboard ? 0 : WAIT_MINUTES) : edge.walk);
      const count = bestCount + (riding && !onboard ? 1 : 0);
      const old = distances.get(nextKey) ?? Infinity;
      if (time < old || (time === old && count < counts.get(nextKey))) {
        distances.set(nextKey, time); counts.set(nextKey, count); previous.set(nextKey, { previous: best, from: nodeKey, ...edge });
      }
    }
  }
  if (!end) throw new Error('東京メトロ内の経路が見つかりません。目的地はそのまま保持しています。');
  const edges = [];
  for (let key = end; previous.has(key); key = previous.get(key).previous) edges.unshift(previous.get(key));
  const steps = [];
  for (const edge of edges) {
    const a = network.nodes.get(edge.from), b = network.nodes.get(edge.to);
    if (edge.type === 'transfer') {
      steps.push({ type: 'transfer', from: a.stationId, to: b.stationId, fromLine: a.line, toLine: b.line,
        walk: edge.walk, outside: edge.outside, note: edge.note, sameLine: a.line === b.line });
      continue;
    }
    let last = steps.at(-1);
    if (last?.type !== 'ride' || last.service !== edge.service) {
      const seq = network.services.get(edge.service).sequence;
      const directionKey = seq.indexOf(edge.to) > seq.indexOf(edge.from) ? seq.at(-1) : seq[0];
      last = { type: 'ride', service: edge.service, line: edge.line, from: a.stationId, to: b.stationId,
        direction: network.nodes.get(directionKey).stationId, stops: [a.stationId], minutes: 0 };
      steps.push(last);
    }
    last.to = b.stationId; last.stops.push(b.stationId); last.minutes += edge.minutes;
  }
  const rides = steps.filter(s => s.type === 'ride').length;
  const transfers = Math.max(0, rides - 1);
  return { from, to, minutes: distances.get(end), transfers, steps, edges,
    rideMinutes: steps.filter(s => s.type === 'ride').reduce((n, s) => n + s.minutes, 0),
    walkMinutes: steps.filter(s => s.type === 'transfer').reduce((n, s) => n + s.walk, 0),
    waitMinutes: rides * WAIT_MINUTES };
}
