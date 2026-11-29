import { applyAction, validateState, randomHex, GameError } from './game.mjs';

const LOCAL_KEY = 'metro-wander-local-v1';
const ROOM_KEY = 'metro-wander-room-v1';
export const readStorage = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
export const saveStorage = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
export function cleanConfig(input) {
  const result = {};
  for (const key of ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId']) {
    if (typeof input?.[key] !== 'string' || !input[key].trim()) throw new GameError(`Firebase設定の ${key} が見つかりません。`);
    result[key] = input[key].trim();
  }
  const u = new URL(result.databaseURL);
  if (u.protocol !== 'https:' || !/\.(firebaseio\.com|firebasedatabase\.app)$/.test(u.hostname) || u.username || u.password || u.search || u.hash) throw new GameError('Realtime DatabaseのURLを確認してください。');
  return result;
}
export function parseConfig(text) {
  const object = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1); // Never evaluate pasted JavaScript.
  try {
    return cleanConfig(JSON.parse(object.replace(/([{,]\s*)([a-zA-Z][a-zA-Z0-9]*)(\s*:)/g, '$1"$2"$3').replace(/,\s*}/g, '}')));
  } catch (e) { if (e instanceof GameError) throw e; throw new GameError('FirebaseのWebアプリ設定を、{ から } までコピーしてください。'); }
}
export function invitation(config, roomId, inviteKey, base = globalThis.location?.href) {
  const url = new URL(base); url.search = ''; url.hash = '';
  const encoded = btoa(JSON.stringify(cleanConfig(config))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  url.hash = new URLSearchParams({ room: roomId, key: inviteKey, fb: encoded }).toString();
  return url.href;
}
export function readInvitation(hash = globalThis.location?.hash || '') {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  if (!p.has('room')) return null;
  if (!/^[a-f0-9]{32}$/.test(p.get('room')) || !/^[a-f0-9]{48}$/.test(p.get('key'))) throw new GameError('共有URLの形式が異なります。URL全体を開いてください。');
  let config;
  try { config = cleanConfig(JSON.parse(atob((p.get('fb') || '').replace(/-/g, '+').replace(/_/g, '/')))); }
  catch { throw new GameError('共有URLにFirebase設定がありません。URL全体をコピーしてください。'); }
  return { roomId: p.get('room'), inviteKey: p.get('key'), config };
}
export function rememberedRoom() { return readStorage(ROOM_KEY); }
export function forgetRoom() { try { localStorage.removeItem(ROOM_KEY); } catch {} }

export class LocalStore {
  constructor(stations, fallback, onState, onStatus) {
    this.stations = stations; this.onState = onState; this.onStatus = onStatus; this.connected = true; this.mode = 'local';
    const cached = readStorage(LOCAL_KEY);
    try { this.state = validateState(cached || fallback, stations); } catch { this.state = fallback; }
    this.listener = event => {
      if (event.key !== LOCAL_KEY || !event.newValue) return;
      try { this.state = validateState(JSON.parse(event.newValue), stations); this.onState(this.state); } catch {}
    };
    globalThis.addEventListener?.('storage', this.listener);
    if (!saveStorage(LOCAL_KEY, this.state)) onStatus('storage-warning'); else onStatus('local');
    onState(this.state);
  }
  async mutate(action) {
    const run = () => {
      const current = readStorage(LOCAL_KEY) || this.state;
      const next = applyAction(current, action, this.stations);
      const saved = saveStorage(LOCAL_KEY, next);
      this.state = next; this.onState(next);
      if (!saved) this.onStatus('storage-warning');
      return next;
    };
    return globalThis.navigator?.locks ? navigator.locks.request(LOCAL_KEY, run) : run();
  }
  close() { globalThis.removeEventListener?.('storage', this.listener); }
}

let sdkPromise;
export async function loadFirebase() {
  sdkPromise ||= Promise.all([
    import('https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/12.19.0/firebase-database.js')
  ]).then(([app, auth, db]) => ({ ...app, ...auth, ...db }));
  try { return await sdkPromise; } catch { sdkPromise = null; throw new GameError('共有機能の読み込みに失敗しました。通信状態を確認してください。'); }
}
export class RemoteStore {
  static async open({ config, invite, seed, stations, onState, onStatus }) {
    const sdk = await loadFirebase();
    const normalized = cleanConfig(config);
    const name = `metro-${normalized.projectId}`;
    const app = sdk.getApps().find(a => a.name === name) || sdk.initializeApp(normalized, name);
    const auth = sdk.getAuth(app);
    await auth.authStateReady();
    if (!auth.currentUser) await sdk.signInAnonymously(auth);
    const db = sdk.getDatabase(app), uid = auth.currentUser.uid;
    const roomId = invite?.roomId || randomHex(16), inviteKey = invite?.inviteKey || randomHex(24);
    const roomRef = sdk.ref(db, `rooms/${roomId}`);
    if (!invite) {
      await sdk.set(roomRef, { creatorUid: uid, inviteKey, createdAt: sdk.serverTimestamp(),
        members: { [uid]: inviteKey }, state: validateState(seed, stations) });
    } else {
      // Only this user's membership can be written; rules compare the invitation secret server-side.
      await sdk.set(sdk.ref(db, `rooms/${roomId}/members/${uid}`), inviteKey);
    }
    const store = new RemoteStore();
    Object.assign(store, { sdk, db, uid, config: normalized, roomId, inviteKey, stations, onState, onStatus, mode: 'remote', connected: false, stops: [] });
    store.stateRef = sdk.ref(db, `rooms/${roomId}/state`);
    const first = await sdk.get(store.stateRef);
    if (!first.exists()) throw new GameError('ルームが見つかりません。共有URLを確認してください。');
    store.state = validateState(first.val(), stations);
    const identity = { config: normalized, roomId, inviteKey };
    saveStorage(ROOM_KEY, identity);
    store.stops.push(sdk.onValue(store.stateRef, snapshot => {
      try {
        store.state = validateState(snapshot.val(), stations);
        onState(store.state);
      } catch (e) { store.connected = false; onStatus('error', e.message); }
    }, e => { store.connected = false; onStatus('error', friendlyError(e)); }));
    store.stops.push(sdk.onValue(sdk.ref(db, '.info/connected'), snapshot => {
      store.connected = snapshot.val() === true;
      onStatus(store.connected ? 'online' : 'offline');
    }));
    onState(store.state);
    return store;
  }
  async mutate(action) {
    if (!this.connected) throw new GameError('再接続を待ってから操作してください。');
    let failure;
    const result = await this.sdk.runTransaction(this.stateRef, current => {
      if (current === null) return current; // The SDK may first call with an empty local cache.
      if (current.lastEventId === action.eventId) return undefined;
      try { return applyAction(current, action, this.stations); }
      catch (e) { failure = e; return undefined; }
    }, { applyLocally: false });
    if (!result.committed && result.snapshot.val()?.lastEventId !== action.eventId) throw failure || new GameError('他の操作が反映されました。画面を確認してください。', 'conflict');
    this.state = validateState(result.snapshot.val(), this.stations);
    this.onState(this.state);
    return this.state;
  }
  shareUrl() { return invitation(this.config, this.roomId, this.inviteKey); }
  close() { this.stops.forEach(stop => stop()); }
}
export function friendlyError(e) {
  const code = String(e?.code || e?.message || '');
  if (/permission|PERMISSION_DENIED/i.test(code)) return '共有URLまたはデータベースのルールを確認してください。';
  if (/operation-not-allowed|admin-restricted-operation/.test(code)) return 'FirebaseのAuthenticationで「匿名」を有効にしてください。';
  if (/invalid-api-key|api-key-not-valid/.test(code)) return 'FirebaseのAPIキーを確認してください。';
  if (/network|fetch|offline/i.test(code)) return '通信できません。インターネット接続を確認してください。';
  return e?.message || '共有に接続できませんでした。設定を確認してください。';
}
