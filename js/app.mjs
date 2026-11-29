import { createNetwork, findRoute, LINES } from './network.mjs';
import { initialState, eligibleStations, getHistory, uniformIndex, randomHex } from './game.mjs';
import { LocalStore, RemoteStore, readInvitation, rememberedRoom, forgetRoom, friendlyError, parseConfig, cleanConfig, readStorage, saveStorage } from './sync.mjs';
import { firebaseConfig } from '../firebase-config.js?v=20261129-2';

const $ = id => document.getElementById(id);
const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
let stations, network, state, store, pending = false, connecting = false, blocked = false, status = 'local';
let pickerMode = 'start', pickerLine = '', routeKey = '', historyKey = '', toastTimer, confirmResolve, drawTimer;
let setupConfig = firebaseConfig || readStorage('metro-wander-config-v1');
const station = id => network?.stationById.get(id);
const name = id => station(id)?.name || '';
const lineOf = number => number.startsWith('Mb') ? 'M' : number[0];
const numbers = s => s.numbers.map(n => `<span class="number-badge" style="--color:${LINES[lineOf(n)].color}" aria-label="${LINES[lineOf(n)].name} ${esc(n)}">${esc(n)}</span>`).join('');
const pills = s => [...new Set(s.numbers.map(lineOf))].map(l => `<span class="line-pill" style="--color:${LINES[l].color}">${LINES[l].name}</span>`).join('');
const announcement = text => { $('announcement').textContent = text; };
function toast(message) {
  clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5500);
}
function setStatus(value, message = '') {
  status = value;
  const labels = { local: 'この端末に保存', online: '共同編集 · 接続中', offline: '再接続しています', connecting: '共有に接続しています', error: '共有に接続できません', 'storage-warning': '一時保存のみ' };
  $('connection').textContent = labels[value] || value;
  $('connection').className = `connection ${value}`;
  const warning = message || ({ offline: '通信が戻ると自動で同期します。再接続まで操作をお待ちください。', 'storage-warning': '保存領域を使えません。このページを閉じると進行状況が失われる可能性があります。' })[value];
  $('connection-notice').textContent = warning || ''; $('connection-notice').hidden = !warning;
  renderControls();
}
function received(next) {
  const previous = state; state = next; render();
  if (previous && previous.destination !== next.destination && next.destination) announcement(`次の目的地は${name(next.destination)}駅です。`);
}
function renderControls() {
  if (!state) return;
  const disabled = pending || connecting || blocked || (store?.mode === 'remote' && !store.connected);
  for (const id of ['start-button','change-button','draw-button','arrive-button','reset-button','skip-button']) $(id).disabled = disabled;
  $('draw-button').hidden = !!state.destination;
  $('arrive-button').hidden = !state.destination;
  if (!state.destination && !eligibleStations(state, stations).length) $('draw-button').disabled = true;
  $('share-button').disabled = pending || connecting;
  $('new-room-button').disabled = pending || connecting;
  document.querySelectorAll('[data-move]').forEach(button => { button.disabled = disabled; });
  $('connect-share').disabled = connecting || pending;
  if (location.protocol === 'file:') $('connect-share').disabled = true;
  $('share-label').textContent = store?.mode === 'remote' ? '共同編集URL' : '友達と共有';
}
function render() {
  if (!state || !network) return;
  const started = !!state.start;
  $('current-name').textContent = started ? name(state.current) : 'どこから出かける？';
  $('current-lines').innerHTML = started ? numbers(station(state.current)) : '';
  $('start-section').hidden = started; $('game-section').hidden = !started; $('change-button').hidden = !started;
  if (!started) { renderControls(); return; }
  const candidates = eligibleStations(state, stations);
  $('candidate-count').textContent = `抽選対象 あと${candidates.length}駅`;
  const history = getHistory(state), target = station(state.destination || history.at(-1)?.stationId);
  $('empty-destination').hidden = !!target; $('destination-details').hidden = !target;
  if (target) {
    $('destination-numbers').innerHTML = numbers(target); $('destination-name').textContent = target.name;
    $('destination-kana').textContent = target.kana; $('destination-lines').innerHTML = pills(target);
    $('destination-address').textContent = target.addresses.join('\n');
    $('destination-card').style.setProperty('--destination-color', LINES[lineOf(target.numbers[0])].color);
    const last = history.at(-1);
    $('destination-status').textContent = state.destination ? '次の目的地' : last?.status === 'arrived' ? '到着しました' : '見送った目的地';
  }
  $('next-caption').textContent = state.destination ? 'NEXT DESTINATION' : target ? 'YOUR JOURNEY' : 'NEXT DESTINATION';
  $('action-note').textContent = state.destination ? '着いたら、現在地を更新しよう。' : candidates.length ? '全ての対象駅を、同じ確率で抽選。' : '対象の駅をすべて抽選しました！';
  const newRouteKey = `${state.current}/${state.destination}`;
  if (newRouteKey !== routeKey) { routeKey = newRouteKey; renderRoute(); }
  const newHistoryKey = JSON.stringify([state.start,state.history]);
  if (historyKey !== newHistoryKey) { historyKey = newHistoryKey; renderHistory(history); }
  renderControls();
}
function stationPoint(id, line, end = false) {
  const s = station(id), n = s.numbers.find(n => lineOf(n) === line) || s.numbers[0];
  return `<div class="route-station ${end ? 'route-end' : ''}" style="--color:${LINES[line].color}">${end ? '<span class="end-dot" aria-hidden="true"></span>' : `<span class="number-badge" style="--color:${LINES[line].color}">${esc(n)}</span>`}<div><strong>${esc(s.name)}</strong></div></div>`;
}
function renderRoute() {
  $('route-section').hidden = !state.destination;
  if (!state.destination) return;
  $('route-error').hidden = true;
  try {
    const route = findRoute(network, state.current, state.destination);
    $('route-summary').innerHTML = `<strong>約${route.minutes}<small>分</small></strong><span>乗換 ${route.transfers}回</span>`;
    const html = [];
    for (let i = 0; i < route.steps.length; i++) {
      const step = route.steps[i];
      if (step.type === 'ride') {
        html.push(stationPoint(step.from, step.line));
        const passing = step.stops.slice(1,-1);
        const directNote = step.service === 'Mb' ? '<p class="ride-detail">方南町〜池袋の直通列車を利用。中野坂上止まりの場合は同駅で乗換。</p>' : step.line === 'C' && step.direction === 'kita-ayase' ? '<p class="ride-detail">北綾瀬行きを利用。綾瀬止まりの場合は同駅で北綾瀬行きに乗換。</p>' : '';
        html.push(`<div class="route-ride" style="--color:${LINES[step.line].color}"><p class="ride-label">${LINES[step.line].name}</p><p class="ride-direction">${esc(name(step.direction))}方面 · 各駅停車</p><p class="ride-detail">${step.stops.length - 1}駅 · 乗車 約${step.minutes}分</p>${directNote}${passing.length ? `<details><summary>途中の${passing.length}駅を見る</summary><ol class="stops-list">${passing.map(id => `<li>${esc(name(id))}</li>`).join('')}</ol></details>` : ''}</div>`);
        html.push(stationPoint(step.to, step.line, i === route.steps.length - 1));
      } else {
        if (i === 0) html.push(stationPoint(step.from, step.fromLine));
        const title = step.from === step.to ? name(step.from) : `${name(step.from)} → ${name(step.to)}`;
        const isChange = route.steps.slice(0,i).some(s => s.type === 'ride') && route.steps.slice(i+1).some(s => s.type === 'ride');
        html.push(`<div class="transfer-card ${step.outside ? 'outside' : ''}">${step.outside ? '<span class="transfer-tag">改札外へ出ます</span>' : ''}<strong>${esc(title)}</strong><p>${isChange ? step.sameLine ? '列車を乗換' : `${LINES[step.toLine].name}に乗換` : '徒歩で連絡'} · 徒歩 約${step.walk}分</p>${step.note ? `<p>${esc(step.note)}</p>` : ''}<button class="text-button" data-move="${esc(step.to)}">ここを現在地にする</button></div>`);
        if (i === route.steps.length - 1) html.push(stationPoint(step.to, step.toLine, true));
      }
    }
    $('route-steps').innerHTML = html.join('');
    $('route-steps').querySelectorAll('[data-move]').forEach(button => {
      button.disabled = pending || blocked || (store?.mode === 'remote' && !store.connected);
      button.addEventListener('click', async () => {
        const revision = state.revision;
        if (await confirm(`現在地を変更`, `${name(button.dataset.move)}駅を現在地にします。抽選履歴と目的地は引き継ぎます。`, '現在地にする')) await dispatch('move', { stationId: button.dataset.move, expectedRevision: revision });
      });
    });
  } catch (e) {
    $('route-summary').innerHTML = ''; $('route-steps').innerHTML = '';
    $('route-error').textContent = `${e.message} 抽選結果は変更していません。`;
    $('route-error').hidden = false;
  }
}
function renderHistory(history) {
  $('history-count').textContent = `${history.length}駅`;
  $('history-empty').hidden = history.length > 0;
  $('history-list').innerHTML = history.map((item,i) => `<li class="history-row"><span class="history-index">${String(i + 1).padStart(2,'0')}</span><span class="history-info"><strong>${esc(name(item.stationId))}</strong><small>${esc(name(item.fromId))} から抽選</small></span><span class="history-state ${item.status}">${({ drawn:'移動中', arrived:'到着', skipped:'見送り' })[item.status]}</span></li>`).join('') + `<li class="history-start">スタート：${esc(name(state.start))}</li>`;
}
function normalize(value) { return value.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0)-0x60)).replaceAll('麹','麴').replaceAll('ヶ','ケ').replaceAll('が','か').replace(/駅$|[\s〈〉<>・-]/g,''); }
function openPicker(mode) {
  pickerMode = mode; pickerLine = ''; $('station-search').value = '';
  $('station-dialog-title').textContent = mode === 'start' ? 'スタート駅を選ぶ' : '現在地を変更';
  renderFilters(); renderStations(); $('station-dialog').showModal();
  // Avoid automatically raising the iPhone keyboard; the search field remains one tap away.
  $('station-dialog').querySelector('[data-close]').focus({ preventScroll:true });
}
function renderFilters() {
  $('line-filters').innerHTML = `<button data-line="" class="${!pickerLine?'active':''}" aria-pressed="${!pickerLine}" style="min-width:56px">全て</button>` + Object.keys(LINES).map(l=>`<button data-line="${l}" class="${pickerLine===l?'active':''}" aria-pressed="${pickerLine===l}" aria-label="${LINES[l].name}" style="border-bottom:4px solid ${LINES[l].color}">${l}</button>`).join('');
  $('line-filters').querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{pickerLine=b.dataset.line;renderFilters();renderStations();}));
}
function renderStations() {
  const query = normalize($('station-search').value);
  const found = stations.filter(s => (!pickerLine || s.numbers.some(n=>lineOf(n)===pickerLine)) && [s.name,s.kana,s.id,...s.numbers].some(v=>normalize(v).includes(query)));
  $('station-results').innerHTML = found.length ? found.map(s=>`<button class="station-option" data-station="${s.id}"><span><strong>${esc(s.name)}</strong><small>${esc(s.kana)}</small></span><span class="station-numbers">${numbers(s)}</span></button>`).join('') : '<p class="muted">一致する駅がありません。</p>';
  $('station-results').querySelectorAll('button').forEach(b=>b.addEventListener('click',async()=>{
    const id=b.dataset.station; $('station-dialog').close();
    await dispatch(pickerMode === 'start' ? 'start' : 'move', { stationId:id });
  }));
}
function confirm(title, message, label) {
  $('confirm-title').textContent=title;$('confirm-message').textContent=message;$('confirm-ok').textContent=label;
  $('confirm-dialog').showModal(); $('confirm-cancel').focus();
  return new Promise(resolve=>{confirmResolve=resolve;});
}
async function dispatch(type, fields = {}) {
  if (pending || connecting || blocked) return;
  if (store.mode === 'remote' && !store.connected) { toast('再接続を待ってから操作してください。'); return; }
  const action = { type, eventId:randomHex(), expectedRevision:state.revision, ...fields };
  if (type==='reset') action.newGameId=randomHex();
  if (type==='draw') {
    const candidates=eligibleStations(state,stations);
    if (!candidates.length) return;
    action.stationId=candidates[uniformIndex(candidates.length)].id;
  }
  pending=true;renderControls();
  let animation=Promise.resolve();
  if (type==='draw') {
    $('draw-overlay').hidden=false;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {let i=0;drawTimer=setInterval(()=>{$('draw-name').textContent=stations[(i++ * 17)%stations.length].name;},85);}
    else $('draw-name').textContent='抽選中';
    animation=new Promise(resolve=>setTimeout(resolve,reduced?200:850));
  }
  const slow=setTimeout(()=>{toast('通信の完了を待っています。このままお待ちください。');},12000);
  try { await Promise.all([store.mutate(action),animation]); if(type==='arrive')toast(`${name(state.current)}駅に到着！`); }
  catch(e) {await animation;toast(friendlyError(e));}
  finally {clearTimeout(slow);clearInterval(drawTimer);$('draw-overlay').hidden=true;pending=false;render();}
}
async function openSharing() {
  $('share-error').hidden=true;
  if(store?.mode !== 'remote' && setupConfig && location.protocol !== 'file:') {
    try { await connectRemote(null,cleanConfig(setupConfig)); }
    catch(e) { toast(friendlyError(e)); return; }
  }
  const active=store?.mode==='remote';$('share-active').hidden=!active;$('share-setup').hidden=active;
  if(active)$('share-url').value=store.shareUrl();
  else if(setupConfig)$('firebase-input').value=JSON.stringify(setupConfig,null,2);
  if(location.protocol === 'file:'){
    $('share-error').textContent='別のスマートフォンとの共有は、GitHub Pagesの公開URLから利用してください。';$('share-error').hidden=false;
  }
  $('share-dialog').showModal();
}
async function connectRemote(invite = null, config = null) {
  connecting=true;blocked=!!invite;setStatus('connecting');
  let replacement;
  try {
    replacement=await RemoteStore.open({ config:config || invite.config,invite,seed:state,stations,onState:received,onStatus:setStatus });
    store?.close();store=replacement;blocked=false;
    setupConfig=store.config;saveStorage('metro-wander-config-v1',setupConfig);
    history.replaceState(null,'',store.shareUrl());
    $('share-error').hidden=true;
  } catch(e) {
    const message=friendlyError(e);
    if(invite){blocked=true;setStatus('error',`${message} 共有への接続は完了していません。設定メニューから別のゲームを始めることもできます。`);}
    else {setStatus('local');$('share-error').textContent=message;$('share-error').hidden=false;}
    throw e;
  } finally {connecting=false;render();}
}
async function copyUrl() {
  const text=store.shareUrl();
  try {await navigator.clipboard.writeText(text);toast('共同編集URLをコピーしました。');}
  catch {$('share-url').focus();$('share-url').select();toast('URLを長押ししてコピーしてください。');}
}
function wireEvents() {
  document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>b.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));
  $('start-button').addEventListener('click',()=>openPicker('start'));
  $('change-button').addEventListener('click',()=>openPicker('move'));
  $('station-search').addEventListener('input',renderStations);
  $('draw-button').addEventListener('click',()=>dispatch('draw'));
  $('arrive-button').addEventListener('click',()=>dispatch('arrive'));
  $('skip-button').addEventListener('click',async()=>{
    const revision=state.revision;
    if(await confirm('今回の目的地を見送る',`${name(state.destination)}駅は抽選履歴に残り、もう一度抽選されることはありません。`,'見送る'))await dispatch('skip',{expectedRevision:revision});
  });
  $('share-button').addEventListener('click',openSharing);
  $('connect-share').addEventListener('click',async()=>{
    $('share-error').hidden=true;
    try {const config=parseConfig($('firebase-input').value);await connectRemote(null,config);$('share-dialog').close();openSharing();}
    catch(e){$('share-error').textContent=friendlyError(e);$('share-error').hidden=false;}
  });
  $('copy-share').addEventListener('click',copyUrl);
  $('native-share').addEventListener('click',async()=>{
    if(!navigator.share){await copyUrl();return;}
    try{await navigator.share({title:'メトロさんぽ',text:'同じルームで駅巡りしよう',url:store.shareUrl()});}catch(e){if(e.name!=='AbortError')toast('共有できませんでした。URLをコピーしてください。');}
  });
  $('menu-button').addEventListener('click',()=>{
    $('room-description').textContent=store?.mode==='remote'?'共有URLを持つ友達と、全員で操作できます。':'この端末に進行状況を保存しています。';$('settings-dialog').showModal();
  });
  $('reset-button').addEventListener('click',async()=>{
    const revision=state.revision;$('settings-dialog').close();
    if(await confirm('ゲームをリセット','スタート駅・現在地・抽選履歴を消去します。共有中は全員に反映されます。','リセットする'))await dispatch('reset',{expectedRevision:revision});
  });
  $('new-room-button').addEventListener('click',async()=>{
    $('settings-dialog').close();
    if(await confirm('別のゲームを始める','この端末で新しいゲームを始めます。共有中のルームは、元のURLから引き続き再開できます。','新しく始める')){
      store?.close();forgetRoom();history.replaceState(null,'',location.pathname);blocked=false;routeKey='';historyKey='';
      const fresh=initialState();saveStorage('metro-wander-local-v1',fresh);
      store=new LocalStore(stations,fresh,received,setStatus);render();
    }
  });
  $('about-button').addEventListener('click',()=>$('about-dialog').showModal());
  $('confirm-ok').addEventListener('click',()=>{confirmResolve?.(true);confirmResolve=null;$('confirm-dialog').close();});
  $('confirm-cancel').addEventListener('click',()=>$('confirm-dialog').close());
  $('confirm-dialog').addEventListener('close',()=>{confirmResolve?.(false);confirmResolve=null;});
  window.addEventListener('hashchange',()=>location.reload());
  window.addEventListener('online',()=>{if(store?.mode==='remote'&&!store.connected)setStatus('offline');});
}
async function boot() {
  try {
    const response=await fetch(new URL('../data/stations.json',import.meta.url));
    if(!response.ok)throw new Error('駅データを取得できませんでした。');
    const data=await response.json();stations=data.stations;network=createNetwork(stations);
    $('line-legend').innerHTML=Object.entries(LINES).map(([id,l])=>`<span class="line-dot" style="--color:${l.color}" title="${l.name}">${id}</span>`).join('');
    wireEvents();store=new LocalStore(stations,initialState(),received,setStatus);$('app').hidden=false;
    let invite;
    try{invite=readInvitation() || rememberedRoom();if(invite)cleanConfig(invite.config);}
    catch(e){blocked=true;setStatus('error',e.message);render();return;}
    if(invite){try{await connectRemote(invite);}catch{}}
    render();
  }catch(e){$('load-error').textContent=`${e.message} ページを読み込み直してください。`;$('load-error').hidden=false;}
}
boot();
