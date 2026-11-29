export const DATA_VERSION = '2026-11-29';
export class GameError extends Error { constructor(message, code = 'invalid') { super(message); this.code = code; } }
export function randomHex(bytes = 12, cryptoSource = globalThis.crypto) {
  return Array.from(cryptoSource.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('');
}
// Rejection sampling removes modulo bias. Each eligible station has exactly 1/n probability.
export function uniformIndex(length, cryptoSource = globalThis.crypto) {
  if (!Number.isInteger(length) || length < 1 || length > 144) throw new GameError('抽選できる駅がありません。');
  const range = 0x100000000, limit = range - range % length;
  const buffer = new Uint32Array(1);
  do { cryptoSource.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % length;
}
export function initialState(gameId = randomHex()) {
  return { schema: 1, dataset: DATA_VERSION, gameId, revision: 0, start: '', current: '', destination: '', historyCount: 0,
    lastAction: 'reset', lastEventId: gameId };
}
export function getHistory(state) { return Object.entries(state?.history || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => ({ key, ...item })); }
export function eligibleStations(state, stations) {
  const excluded = new Set([state.start, state.current, ...getHistory(state).map(h => h.stationId)]);
  return stations.filter(s => !excluded.has(s.id));
}
export function validateState(state, stations) {
  const ids = new Set(stations.map(s => s.id));
  if (!state || state.schema !== 1 || state.dataset !== DATA_VERSION || !Number.isInteger(state.revision) || state.revision < 0) throw new GameError('データの形式が異なります。ページを更新してください。');
  for (const field of ['start', 'current', 'destination']) if (state[field] !== '' && !ids.has(state[field])) throw new GameError('不正な駅データです。');
  const history = getHistory(state);
  if (history.length !== state.historyCount || history.length > 143 || new Set(history.map(h => h.stationId)).size !== history.length) throw new GameError('抽選履歴を読み込めません。');
  for (let i = 0; i < history.length; i++) {
    const item = history[i];
    if (item.key !== String(i + 1).padStart(3, '0') || !ids.has(item.stationId) || !ids.has(item.fromId) || item.stationId === state.start || !['drawn', 'arrived', 'skipped'].includes(item.status)) throw new GameError('抽選履歴の形式が異なります。');
    if (i < history.length - 1 && item.status === 'drawn') throw new GameError('抽選履歴の状態が異なります。');
  }
  const last = history.at(-1);
  if (state.destination && (!last || last.stationId !== state.destination || last.status !== 'drawn')) throw new GameError('目的地と履歴が一致しません。');
  if (!state.destination && last?.status === 'drawn') throw new GameError('目的地が見つかりません。');
  if ((!state.start && (state.current || history.length)) || (state.start && !state.current)) throw new GameError('スタート駅が不正です。');
  return state;
}
export function applyAction(previous, action, stations) {
  validateState(previous, stations);
  if (previous.lastEventId === action.eventId) return previous;
  if (action.expectedRevision !== previous.revision) throw new GameError('友達の操作が反映されました。画面を確認して、もう一度操作してください。', 'conflict');
  const next = structuredClone(previous), ids = new Set(stations.map(s => s.id));
  const requireStation = id => { if (!ids.has(id)) throw new GameError('駅を選択してください。'); };
  const lastKey = String(next.historyCount).padStart(3, '0');
  switch (action.type) {
    case 'start':
      if (next.start) throw new GameError('ゲームはすでに開始されています。', 'conflict');
      requireStation(action.stationId); next.start = action.stationId; next.current = action.stationId; break;
    case 'draw': {
      if (!next.current) throw new GameError('スタート駅を選択してください。');
      if (next.destination) throw new GameError('到着するか、今回の目的地を見送ってから抽選してください。');
      const candidates = eligibleStations(next, stations);
      // Destination chosen ONCE before the transaction; a retry never rerolls it.
      if (!candidates.some(s => s.id === action.stationId)) throw new GameError('この駅は抽選対象に含まれません。');
      next.destination = action.stationId; next.historyCount++;
      next.history ||= {};
      next.history[String(next.historyCount).padStart(3, '0')] = { stationId: action.stationId, fromId: next.current, status: 'drawn', eventId: action.eventId };
      break;
    }
    case 'arrive':
      if (!next.destination) throw new GameError('移動中の目的地はありません。', 'conflict');
      next.current = next.destination; next.history[lastKey].status = 'arrived'; next.destination = ''; break;
    case 'move':
      if (!next.start) throw new GameError('先にスタート駅を選択してください。');
      requireStation(action.stationId); next.current = action.stationId;
      if (next.current === next.destination) { next.history[lastKey].status = 'arrived'; next.destination = ''; }
      break;
    case 'skip':
      if (!next.destination) throw new GameError('移動中の目的地はありません。', 'conflict');
      next.history[lastKey].status = 'skipped'; next.destination = ''; break;
    case 'reset': {
      const fresh = initialState(action.newGameId);
      fresh.revision = previous.revision; Object.assign(next, fresh); delete next.history; break;
    }
    default: throw new GameError('未対応の操作です。');
  }
  next.revision++; next.lastAction = action.type; next.lastEventId = action.eventId;
  return validateState(next, stations);
}
