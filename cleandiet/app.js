// =====================================================================
// 클린다이어트 체크 — 앱 동작
// 데이터는 이 기기(localStorage)에 먼저 저장되고, 서버 주소가 있으면
// 구글 앱스크립트(구글 시트)로 자동 동기화됩니다. 사람마다 따로 기록됩니다.
// =====================================================================

// ================== 설정 ==================
// 매나테크 회원관리 구글 앱스크립트 웹앱 주소 (회원관리 app/index.html 의 EXEC_URL 과 같은 주소).
// 회원관리 Apps Script 의 CleanDiet.gs 가 클린다이어트 기록을 저장합니다.
const DEFAULT_EXEC_URL = 'https://script.google.com/macros/s/AKfycbzAWSWOiaz_Y28aLQsnQabln77Re8kD4nKdIN8MYj7zDnuBYUnILvGyApalgyzDT5M/exec';

// ================== 저장소 ==================
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('저장 공간이 부족합니다'); } }
};
let people = LS.get('cd_people', []);
let curId = LS.get('cd_cur', people[0] && people[0].id);
let tab = 'today';
let viewDate = ymd(new Date());
let measureSeg = 'inbody';
// 매나테크 회원번호 로그인 모드 (회원관리 안의 cleandiet/index.html 에서 켜짐)
const MEMBER_MODE = !!window.MEMBER_MODE;
let msess = MEMBER_MODE ? LS.get('cd_msess', null) : null; // { no, pw, me, list, active, pid, at }
let mFilter = 'all', mQuery = '';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const now = () => Date.now();

function cur() {
  if (MEMBER_MODE) {
    if (!msess || !msess.me || msess.me.admin) return null;
    return people.find((p) => p.id === msess.pid) || people.find((p) => p.memberNo && p.memberNo === msess.no) || null;
  }
  return people.find((p) => p.id === curId) || null;
}
function savePeople() { LS.set('cd_people', people); LS.set('cd_cur', curId); }

// ================== 날짜 ==================
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function pd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = pd(s); d.setDate(d.getDate() + n); return ymd(d); }
function diffDays(a, b) { return Math.round((pd(b) - pd(a)) / 86400000); } // b - a
const WD = ['일', '월', '화', '수', '목', '금', '토'];
function fmtD(s, withWd = true) { const d = pd(s); return (d.getMonth() + 1) + '/' + d.getDate() + (withWd ? ' (' + WD[d.getDay()] + ')' : ''); }
function hm(d = new Date()) { return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function toMin(t) { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); }

// ================== 참가자 모델 ==================
function newPerson(name, start, pin) {
  return {
    id: uid(), name, start, pin: pin || '', parts: { reset: 1, w3: 1, m3: 1 }, pu: now(),
    settings: { times: {}, doses: {}, quantumItems: QUANTUM_DEFAULT.slice(), u: now() },
    logs: {}, cond: {}, inbody: {}, quantum: {}
  };
}

// 진행 일정: [{phase, from(일차 0부터), len}]
function segments(p) {
  const out = []; let at = 0;
  PROGRAM_PARTS.forEach((part) => {
    if (!p.parts || p.parts[part.k] === 0) return;
    part.segs.forEach(([ph, len]) => { out.push({ phase: ph, from: at, len, part: part.label }); at += len; });
  });
  return out;
}
function totalDays(p) { return segments(p).reduce((a, s) => a + s.len, 0); }

// 날짜 → 단계 정보
function phaseOn(p, date) {
  const d = diffDays(p.start, date);
  if (d < 0) return { before: true, dayNo: d };
  const segs = segments(p);
  for (const s of segs) {
    if (d >= s.from && d < s.from + s.len) return { phase: s.phase, dayNo: d + 1, dayIn: d - s.from + 1, len: s.len, part: s.part, total: totalDays(p) };
  }
  return { phase: 'fasting', after: true, dayNo: d + 1, total: totalDays(p) };
}

// 단계의 슬롯(시간·섭취량은 사람별 설정 반영)
function slotsOf(p, ph) {
  const def = PHASES[ph]; if (!def) return [];
  const st = p.settings || {};
  const ex = EXTRA_PHASES.includes(ph) ? extrasOf(p) : {};
  return def.slots.map((s) => {
    const custom = st.custom && st.custom[ph + '.' + s.k];
    const items = custom ? custom.map(([k, dose]) => ({ k, dose: dose || '', opt: false }))
      : s.items.filter((x) => !x[2]).map(([k, dose]) => {
        const ov = st.doses && st.doses[ph + '.' + k];
        return { k, dose: (ov != null && ov !== '') ? ov : dose, opt: false };
      });
    Object.entries(ex).forEach(([k, e]) => { if (e.on && (e.slots || []).includes(s.k) && !items.some((i) => i.k === k)) items.push({ k, dose: e.dose || '', opt: false, extra: true }); });
    return { k: s.k, label: s.label, sub: s.sub, tip: s.tip, time: (st.times && st.times[ph + '.' + s.k]) || s.time, items, custom: !!custom };
  });
}
// 사람별 추가구성: { 항목키: { on, dose, slots:[시간대] } }
function extrasOf(p) {
  const st = (p.settings && p.settings.extras) || {};
  const out = {};
  Object.keys(EXTRA_DEFAULT).concat(Object.keys(st)).forEach((k) => { out[k] = Object.assign({ on: false, dose: '', slots: EXTRA_DEFAULT[k] ? EXTRA_DEFAULT[k].slots.slice() : ['lunch', 'dinner'] }, st[k] || {}); });
  return out;
}
// 시간대(기본 일정) 목록 — 설정 화면용
function baseSlots(ph) { return PHASES[ph].slots; }
function doseText(it) {
  const I = ITEMS[it.k];
  if (I.fixed) return '';
  if (it.dose === '' || it.dose == null) return '<span class="ds blank">(  )' + esc(I.unit) + '</span>';
  return '<span class="ds">' + esc(it.dose) + esc(I.unit) + '</span>';
}
function doseStr(it) { const I = ITEMS[it.k]; return I.fixed ? '' : (it.dose ? it.dose + I.unit : ''); }

function logOf(p, date, slot) { return p.logs[date + '|' + slot] || null; }
function slotProgress(p, date, slot) {
  const L = logOf(p, date, slot.k); const req = slot.items.filter((i) => !i.opt);
  const got = req.filter((i) => L && L.items && L.items[i.k]).length;
  return { got, total: req.length, done: req.length > 0 && got === req.length };
}
function dayProgress(p, date) {
  const ph = phaseOn(p, date); if (ph.before) return null;
  const slots = slotsOf(p, ph.phase); let got = 0, total = 0, doneSlots = 0;
  slots.forEach((s) => { const r = slotProgress(p, date, s); got += r.got; total += r.total; if (r.done) doneSlots++; });
  return { got, total, pct: total ? Math.round(got / total * 100) : 0, doneSlots, slots: slots.length, ph };
}

// 변경 → 저장 + 동기화 예약
function touch(p) { p.dirty = 1; savePeople(); scheduleSync(); }

// ================== 화면 공통 ==================
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 2200); }
function render() {
  const p = cur();
  const m = $('#main');
  if (MEMBER_MODE) {
    document.body.classList.toggle('login', !msess);
    if (!msess) { $('#personBtn').textContent = '로그인'; m.innerHTML = loginHtml(); return; }
    $('#personBtn').textContent = '👤 ' + msess.me.name + ' ▾';
    if (!p && !['info', 'members'].includes(tab)) tab = msess.me.admin ? 'members' : tab;
  } else $('#personBtn').textContent = p ? '👤 ' + p.name + ' ▾' : '참가자';
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (MEMBER_MODE && tab === 'members') { m.innerHTML = renderMembers(); return; }
  if (!p && tab !== 'info') { m.innerHTML = MEMBER_MODE ? memberStartHtml() : welcomeHtml(); return; }
  const fn = { today: renderToday, records: renderRecords, measure: renderMeasure, info: renderInfo, settings: renderSettings }[tab];
  m.innerHTML = fn(p);
  if (tab === 'records' || tab === 'measure') bindCharts();
}
function openSheet(title, html) {
  $('#sheet').innerHTML = '<div class="sheet-bg" data-act="closeSheetBg"><div class="sheet"><h2>' + esc(title) +
    '<button type="button" class="x" data-act="closeSheet">✕</button></h2>' + html + '</div></div>';
}
function closeSheet() { $('#sheet').innerHTML = ''; }

function welcomeHtml() {
  return `<div class="card welcome">
    <img src="icon-192.png?v=1" alt="">
    <h2>클린다이어트를 시작해요</h2>
    <p class="muted">먹은 시간과 방법을 체크하고, 인바디·양자측정 결과를 기록합니다.<br>여러 명이 함께 해도 사람별로 따로 기록돼요.</p>
  </div>
  <div class="card">${personFormHtml(null)}
    <div class="btns" style="margin-top:14px"><button class="btn pri grow" data-act="addPerson">시작하기</button></div>
  </div>
  <div class="card"><h3>다른 기기에서 쓰던 기록이 있나요?</h3>
    <p class="muted">서버가 연결되어 있으면 이름과 PIN으로 불러올 수 있어요.</p>
    <button class="btn" data-act="loadPersonSheet">기록 불러오기</button></div>
  <p class="notice">${esc(DISCLAIMER)}</p>`;
}
function personFormHtml(p) {
  const parts = (p && p.parts) || { reset: 1, w3: 1, m3: 1 };
  const mno = (p && p.memberNo) || (MEMBER_MODE && msess && !msess.me.admin ? msess.no : '');
  return `<label class="f">이름</label><input type="text" id="pfName" value="${esc(p ? p.name : (MEMBER_MODE && msess && !msess.me.admin ? msess.me.name : ''))}" placeholder="예: 홍길동">
  <label class="f">매나테크 회원번호${MEMBER_MODE ? '' : ' (선택 · 회원관리와 연결할 때)'}</label><input type="text" inputmode="numeric" id="pfNo" value="${esc(mno)}" ${MEMBER_MODE ? 'readonly' : ''} placeholder="예: 1234567">
  <label class="f">시작일 (3일 리셋 첫날)</label><input type="date" id="pfStart" value="${esc(p ? p.start : ymd(new Date()))}">
  <label class="f">PIN 4자리 (다른 기기에서 불러올 때 사용, 선택)</label><input type="password" inputmode="numeric" maxlength="8" id="pfPin" value="${esc(p ? p.pin : '')}" placeholder="예: 1234">
  <label class="f">프로그램 구성</label>
  <div class="chips">${PROGRAM_PARTS.map((pt) => `<label class="chip ${parts[pt.k] !== 0 ? 'on' : ''}"><input type="checkbox" class="hidden pfPart" data-k="${pt.k}" ${parts[pt.k] !== 0 ? 'checked' : ''}>${esc(pt.label)}</label>`).join('')}</div>`;
}
function readPersonForm(root) {
  const name = $('#pfName', root).value.trim(); const start = $('#pfStart', root).value; const pin = $('#pfPin', root).value.trim();
  const parts = {}; root.querySelectorAll('.pfPart').forEach((c) => { parts[c.dataset.k] = c.checked ? 1 : 0; });
  if (!name) { toast('이름을 입력하세요'); return null; }
  if (!start) { toast('시작일을 입력하세요'); return null; }
  if (!Object.values(parts).some(Boolean)) { toast('프로그램을 하나 이상 선택하세요'); return null; }
  const memberNo = $('#pfNo', root) ? $('#pfNo', root).value.trim() : '';
  return { name, start, pin, parts, memberNo };
}

// ================== 회원 로그인 (member.html) ==================
function loginHtml() {
  return `<div class="card welcome"><img src="icon-192.png?v=1" alt="">
    <h2>매나테크 회원 로그인</h2>
    <p class="muted">회원관리 프로그램과 같은 회원번호·비밀번호로 로그인하세요.<br>클린다이어트 진행 중이면 바로 섭취 체크 화면이, 아니면 회원 목록이 열려요.</p></div>
  <div class="card">
    ${execUrl() ? '' : `<label class="f">서버 주소 (앱스크립트 웹앱 URL)</label><input type="url" id="execUrl2" placeholder="https://script.google.com/macros/s/.../exec">`}
    <label class="f">회원번호 <small class="muted">(관리자는 관리자 아이디)</small></label><input type="text" id="mlNo" autocomplete="username" value="${esc(LS.get('cd_mlast', ''))}" placeholder="회원번호">
    <label class="f">비밀번호</label><input type="password" id="mlPw" autocomplete="current-password" placeholder="비밀번호">
    <label class="row" style="gap:6px;margin-top:10px;font-size:14px"><input type="checkbox" id="mlKeep" checked> 이 기기에서 로그인 유지</label>
    <div class="btns" style="margin-top:14px"><button class="btn pri grow" data-act="mlogin">로그인</button></div></div>
  <p class="notice">회원관리에서 로그인한 뒤 [🥗 클린다이어트] 메뉴로 들어오면 자동으로 로그인돼요.</p>`;
}
async function memberLogin(no, pw, keep, first) {
  const r = await api('mlogin', { no, pw });
  const old = msess || {};
  msess = { no, pw: keep ? pw : '', keep, me: r.me, list: r.list || [], active: !!r.active, pid: null, at: Date.now() };
  if (r.person) {
    const rp = r.person; rp.memberNo = rp.memberNo || no;
    const i = people.findIndex((x) => x.id === rp.id);
    if (i >= 0) people[i] = merge(people[i], rp); else people.push(rp);
    msess.pid = rp.id; curId = rp.id;
  } else if (old.pid && old.no === no) msess.pid = old.pid; // 이 기기에서 막 등록해 아직 서버에 없는 경우
  LS.set('cd_msess', keep ? msess : null); LS.set('cd_mlast', no); savePeople(); // 유지 안 함 → 새로 열면 다시 로그인
  if (first) { tab = r.person && r.active ? 'today' : 'members'; viewDate = ymd(new Date()); }
  render();
  return r;
}
function memberLogout() {
  try { sessionStorage.removeItem('gl_login'); } catch (e) {}
  msess = null; LS.set('cd_msess', null); tab = 'today'; render();
}
function cdBadge(cd) {
  if (!cd) return '<span class="mb none">미참여</span>';
  if (cd.active) return `<span class="mb on">섭취중 ${esc(cd.stage.replace(/^D\+\d+\s*/, '') || '')}</span>`;
  if (cd.before) return `<span class="mb pre">시작 예정 ${fmtD(cd.start, false)}</span>`;
  return '<span class="mb done">완료</span>';
}
function memberRows() {
  const q = mQuery.trim();
  return (msess.list || []).map((x, i) => Object.assign({ i }, x)).filter((x) => {
    if (mFilter === 'on' && !(x.cd && x.cd.active)) return false;
    if (mFilter === 'cd' && !(x.cd && !x.cd.active)) return false;
    if (mFilter === 'none' && x.cd) return false;
    if (q && !(x.name.includes(q) || x.no.includes(q))) return false;
    return true;
  });
}
function memberListHtml() {
  const rows = memberRows(); const flat = mFilter !== 'all' || mQuery.trim();
  if (!rows.length) return '<p class="muted" style="padding:12px 0">해당하는 회원이 없어요.</p>';
  return rows.map((x) => `<div class="mem ${x.status === '탈퇴' ? 'out' : ''} ${x.cd ? 'has' : ''}" ${x.cd ? `data-act="memInfo" data-i="${x.i}"` : ''} style="padding-left:${flat ? 4 : 4 + Math.min(x.depth, 6) * 14}px">
      ${!flat && x.depth ? '<span class="tree">└</span>' : ''}<div class="grow"><b>${esc(x.name)}</b>${x.depth === 0 && !msess.me.admin ? ' <span class="tag">나</span>' : ''}
      <div class="muted">${esc([x.type, x.rank, x.no, x.status && x.status !== '활동' ? x.status : ''].filter(Boolean).join(' · '))}</div></div>
      <div class="mr">${cdBadge(x.cd)}${x.cd && x.cd.active && x.cd.today != null ? `<div class="muted">오늘 ${x.cd.today}% · 7일 ${x.cd.rate7 == null ? '-' : x.cd.rate7 + '%'}</div>` : ''}</div></div>`).join('');
}
function renderMembers() {
  const S = msess, L = S.list || [], p = cur();
  const n = { all: L.length, on: L.filter((x) => x.cd && x.cd.active).length, cd: L.filter((x) => x.cd && !x.cd.active).length, none: L.filter((x) => !x.cd).length };
  let h = `<div class="card"><div class="row"><div class="grow"><h3 style="margin:0">👤 ${esc(S.me.name)} 님</h3>
      <div class="muted">${esc([S.me.type, S.me.rank, S.me.admin ? '전체 회원' : '회원번호 ' + S.no].filter(Boolean).join(' · '))}</div></div>
      <button class="btn sm ghost" data-act="mRefresh">↻ 새로고침</button></div>
    ${S.me.admin ? '' : p ? `<div class="btns" style="margin-top:12px"><button class="btn pri grow" data-act="goTab" data-k="today">🥗 내 섭취 체크 ${(() => { const ph = phaseOn(p, ymd(new Date())); return ph.before ? '(시작 전)' : ph.after ? '(완료)' : '· D+' + ph.dayNo; })()}</button></div>`
      : `<div class="btns" style="margin-top:12px"><button class="btn grow" data-act="goTab" data-k="today">🥗 나도 클린다이어트 시작하기</button></div>`}</div>`;
  h += `<div class="card"><h3>${S.me.admin ? '전체 회원' : '내 회원 (본인 + 하위 라인)'} <small class="muted">${n.all}명</small></h3>
    <div class="chips" style="margin-bottom:8px">${[['all', '전체'], ['on', '섭취중'], ['cd', '예정·완료'], ['none', '미참여']].map(([k, lb]) => `<button class="chip ${mFilter === k ? 'on' : ''}" data-act="mFilter" data-k="${k}">${lb} ${n[k]}</button>`).join('')}</div>
    <input type="search" id="mQ" placeholder="이름·회원번호 검색" value="${esc(mQuery)}">
    <div id="mList" style="margin-top:6px">${memberListHtml()}</div>
    <p class="muted" style="margin-top:10px">섭취율은 각 회원이 앱을 열어 동기화한 시점 기준이에요. 회원 정보는 회원관리 시트에서 읽어옵니다.</p></div>`;
  return h;
}
function memberInfoSheet(i) {
  const x = msess.list[i]; if (!x || !x.cd) return; const c = x.cd;
  const dw = c.w0 !== '' && c.w1 !== '' && c.w0 != null && c.w1 != null ? Math.round((c.w1 - c.w0) * 10) / 10 : null;
  openSheet(x.name + ' 님 클린다이어트', `<p class="muted" style="margin-top:0">${esc([x.type, x.rank, x.no].filter(Boolean).join(' · '))}</p>
    <div style="margin-bottom:10px">${cdBadge(c)}</div>
    <table class="q">
      <tr><td>진행</td><td><b>${esc(c.stage || '-')}</b></td></tr>
      <tr><td>기간</td><td>${fmtD(c.start, false)} ~ ${fmtD(c.end, false)}</td></tr>
      <tr><td>오늘 섭취율</td><td>${c.today == null ? '-' : c.today + '%'}</td></tr>
      <tr><td>최근 7일 평균</td><td>${c.rate7 == null ? '-' : c.rate7 + '%'}</td></tr>
      <tr><td>최근 체크</td><td>${esc(c.lastLog || '-')}</td></tr>
      <tr><td>체중</td><td>${c.w0 !== '' && c.w0 != null ? esc(c.w0) + ' → ' + esc(c.w1) + 'kg' + (dw != null ? ` <span class="chg ${dw <= 0 ? 'dn' : 'up'}">${dw > 0 ? '+' : ''}${dw}kg</span>` : '') : '-'}</td></tr>
      <tr><td>마지막 동기화</td><td>${esc(c.synced || '-')}</td></tr></table>`);
}
function memberStartHtml() {
  return `<div class="card welcome"><img src="icon-192.png?v=1" alt="">
    <h2>클린다이어트를 시작해요</h2>
    <p class="muted">${esc(msess.me.name)} 님은 아직 클린다이어트 참가 기록이 없어요.<br>시작일을 정하고 등록하면 이 회원번호로 연결돼요.</p></div>
  <div class="card">${personFormHtml(null)}
    <div class="btns" style="margin-top:14px"><button class="btn pri grow" data-act="addPerson">시작하기</button></div></div>
  <div class="btns" style="justify-content:center"><button class="btn ghost" data-act="goTab" data-k="members">👥 회원 목록 보기</button></div>`;
}
function accountSheet() {
  openSheet('내 계정', `<p><b>${esc(msess.me.name)}</b> <span class="muted">${esc(msess.me.admin ? '관리자' : '회원번호 ' + msess.no)}</span></p>
    <div class="btns"><button class="btn" data-act="mRefresh">↻ 새로고침</button><button class="btn danger" data-act="mLogout">로그아웃</button></div>
    <p class="muted" style="margin-top:12px">로그아웃해도 이 기기의 섭취 기록은 지워지지 않아요.</p>`);
}

// ================== 오늘 ==================
function renderToday(p) {
  const ph = phaseOn(p, viewDate);
  const isToday = viewDate === ymd(new Date());
  let h = `<div class="datenav"><button data-act="day" data-n="-1">‹</button>
    <div class="d">${fmtD(viewDate)}${isToday ? ' · 오늘' : ''}<small>${ph.before ? '시작 ' + (-ph.dayNo) + '일 전' : 'D+' + ph.dayNo}</small></div>
    <button data-act="day" data-n="1">›</button></div>`;
  if (!isToday) h += `<div class="btns" style="justify-content:center;margin:-4px 0 10px"><button class="btn sm ghost" data-act="goToday">오늘로</button></div>`;

  if (ph.before) {
    return h + `<div class="card hero"><div class="ph">시작 전</div><div class="big">${fmtD(p.start)}에 시작해요</div>
      <div class="desc">첫 단계: ${esc(PHASES[segments(p)[0].phase].name)}<br>${esc(PHASES[segments(p)[0].phase].desc)}</div></div>`;
  }
  const P = PHASES[ph.phase]; const dp = dayProgress(p, viewDate);
  // 책자 페이지 머리말: "트루헬스 클렌즈 패키지 / 3주 프로그램 – 1주차 / ○○님의 1주차 제품 섭취법 월 일 ~ 월 일"
  const segFrom = ph.after ? null : addDays(viewDate, -(ph.dayIn - 1)), segTo = ph.after ? null : addDays(segFrom, ph.len - 1);
  const [t1, t2] = P.name.split(' · ');
  h += `<div class="card bk-head">
    <div class="bk-title"><small>트루헬스 클렌즈 패키지</small><b>${esc(t1)}${t2 ? ' – ' + esc(t2) : ''}</b></div>
    <div class="bk-sub"><b>${esc(p.name)}</b> 님의 ${esc(P.short)} 제품 섭취법
      <span>${ph.after ? '프로그램 완료 · 유지 관리' : fmtD(segFrom, false) + ' ~ ' + fmtD(segTo, false) + ' · ' + ph.dayIn + '/' + ph.len + '일째'}</span></div>
    <div class="bar"><i style="width:${dp.pct}%"></i></div>
    <div class="row" style="margin-top:6px;font-size:13px"><span class="grow">오늘 섭취 ${dp.doneSlots}/${dp.slots}회 완료 · 사진을 누르면 체크돼요</span><b>${dp.pct}%</b></div>
    <div class="desc">${esc(P.desc)}</div></div>`;

  const nowMin = toMin(hm());
  const slots = slotsOf(p, ph.phase);
  let nextIdx = -1;
  if (isToday) nextIdx = slots.findIndex((s) => !slotProgress(p, viewDate, s).done && toMin(s.time) + 60 >= nowMin);
  slots.forEach((s, idx) => { h += slotHtml(p, s, idx === nextIdx, idx); });
  h += condHtml(p);
  h += `<p class="notice">${esc(DISCLAIMER)}</p>`;
  return h;
}
// 시간대 아이콘 (책자의 침대·해·시계·달 그림)
const SLOT_ICON = { wake: '🛏️', wake2: '⏰', am:'☀️', lunch: '☀️', pm: '🕑', dinner: '🌙', noon: '☀️', eve: '🌙' };
// 먹는 방법: 그 사람의 실제 제품·양 + 시간대별 안내 문장(content.js HOWTO)
function howtoHtml(p, s) {
  const ph = phaseOn(p, viewDate).phase; const H = HOWTO[ph] || {};
  const tip = H[s.k] || H['*'] || '';
  const list = s.items.filter((i) => !['water', 'yy', 'meal'].includes(i.k)).map((i) => esc(ITEMS[i.k].name) + (doseStr(i) ? ' <b>' + esc(doseStr(i)) + '</b>' : '')).join(' · ');
  if (!list && !tip) return '';
  return `<div class="howto"><div class="howto-h">🥄 먹는 방법</div>${list ? `<div>${list}</div>` : ''}${tip ? `<div class="muted">${esc(tip)}</div>` : ''}</div>`;
}
function slotHtml(p, s, isNow, idx) {
  const L = logOf(p, viewDate, s.k) || {};
  const pr = slotProgress(p, viewDate, s);
  const req = s.items.filter((i) => !i.extra), opt = s.items.filter((i) => i.extra);
  const tile = (it, small) => {
    const on = L.items && L.items[it.k]; const I = ITEMS[it.k];
    const at = on && L.t && L.t[it.k];
    return `<div class="tl ${small ? 'sm' : ''} ${on ? 'on' : ''}" data-act="tick" data-slot="${s.k}" data-item="${it.k}">
      <div class="tl-img">${itemThumb(it.k, 'tl-pic')}<span class="tl-ck">✓</span></div>
      <div class="tl-nm">${esc(I.name)}</div>
      <div class="tl-ds">${I.fixed ? '&nbsp;' : it.dose ? esc(it.dose) + ' ' + esc(I.unit) : '(&nbsp;&nbsp;&nbsp;)' + esc(I.unit)}</div>
      ${at ? `<div class="tl-at">${esc(at)}</div>` : ''}</div>`;
  };
  const chips = L.chips || [];
  return `<div class="bk-slot ${pr.done ? 'done' : ''} ${isNow ? 'now' : ''}">
    <div class="bk-left"><span class="bk-no">${String(idx + 1).padStart(2, '0')}</span>
      <span class="bk-ic">${SLOT_ICON[s.k] || '🥤'}</span>
      <b>${esc(s.label)}</b>${s.sub ? '<small>[' + esc(s.sub) + ']</small>' : ''}
      <span class="bk-tm">${esc(s.time)}</span>
      <span class="badge ${pr.done ? 'ok' : ''}">${pr.done ? '✓ ' + esc(L.at || '완료') : pr.got + '/' + pr.total}</span></div>
    <div class="bk-right">
      <div class="tiles">${req.map((it) => tile(it)).join('')}</div>
      ${opt.length ? `<div class="bk-opt"><span class="bk-opt-h">추가구성</span><div class="tiles">${opt.map((it) => tile(it, 1)).join('')}</div></div>` : ''}
    </div>
    <div class="bk-foot">
    ${howtoHtml(p, s)}
    <div class="slot-f">
      ${pr.done ? `<span class="done-at">✓ ${esc(L.at || '')} 먹음</span>` : `<button class="btn sm pri" data-act="allDone" data-slot="${s.k}">모두 먹었어요${pr.got ? ' (' + pr.got + '/' + pr.total + ')' : ''}</button>`}
      <span class="muted">먹은 시각</span><input type="time" value="${esc(L.at || '')}" data-act-change="slotTime" data-slot="${s.k}">
    </div>
    <div class="memo-h">먹은 방법</div>
    <div class="chips">${METHOD_CHIPS.map((c) => `<button class="chip ${chips.includes(c) ? 'on' : ''}" data-act="chip" data-slot="${s.k}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <details class="memo" ${L.memo ? 'open' : ''}><summary>메모 ${L.memo ? '' : '쓰기'}</summary>
      <textarea style="margin-top:6px" placeholder="예: 트루퓨어를 미지근한 물에 타서 마심" data-act-change="slotMemo" data-slot="${s.k}">${esc(L.memo || '')}</textarea>
    </details>
    ${s.tip && TIPS[s.tip] ? `<div class="tip"><b>${esc(TIPS[s.tip].title)}</b><br>${TIPS[s.tip].body}</div>` : ''}
  </div></div>`;
}
function condHtml(p) {
  const C = p.cond[viewDate] || {};
  const sy = C.sym || [];
  return `<div class="card"><h3>오늘 컨디션 · 호전반응</h3>
    <div class="grid2"><div><label class="f">아침 공복 체중 (kg)</label>
      <input type="number" step="0.1" inputmode="decimal" value="${esc(C.weight || '')}" data-act-change="condWeight" placeholder="예: 62.4"></div>
      <div><label class="f">컨디션</label><select data-act-change="condLevel">
      ${['', '😄 아주 좋음', '🙂 좋음', '😐 보통', '😣 안 좋음', '😫 많이 힘듦'].map((v) => `<option ${C.level === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
    <label class="f">나타난 증상 (해당하는 것을 누르세요)</label>
    <div class="chips">${SYMPTOMS.map((s) => `<button class="chip ${sy.includes(s) ? 'on' : ''}" data-act="sym" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>
    <label class="f">메모</label><textarea data-act-change="condMemo" placeholder="예: 오후에 두통, 물 1L 더 마심">${esc(C.memo || '')}</textarea>
    ${sy.length ? '<p class="muted" style="margin:8px 0 0">증상별 설명은 [안내 › 명현반응]에서 볼 수 있어요. 증상이 심하거나 계속되면 중단하고 상담하세요.</p>' : ''}
  </div>`;
}
function getLog(p, slot) {
  const key = viewDate + '|' + slot;
  if (!p.logs[key]) p.logs[key] = { items: {}, at: '', memo: '', chips: [], u: now() };
  const L = p.logs[key]; L.items = L.items || {}; L.chips = L.chips || [];
  // 구글 시트에서 바로 읽을 수 있도록 단계·시간대·제품 이름을 함께 저장
  const ph = phaseOn(p, viewDate), s = findSlot(p, slot);
  if (s) {
    L.ph = PHASES[ph.phase].name; L.day = ph.dayNo; L.sl = s.label; L.tm = s.time;
    L.nm = {}; s.items.forEach((i) => { L.nm[i.k] = ITEMS[i.k].name + (doseStr(i) ? ' ' + doseStr(i) : '') + (i.extra ? '(추가)' : ''); });
    L.req = s.items.map((i) => i.k);
  }
  return L;
}
// 체크한 시각: 오늘이면 지금 시각, 지난 날짜면 예정 시각
function tickTime(p, slotK) { const s = findSlot(p, slotK); return viewDate === ymd(new Date()) ? hm() : (s ? s.time : ''); }
function findSlot(p, slotK) { const ph = phaseOn(p, viewDate); return slotsOf(p, ph.phase).find((s) => s.k === slotK); }
function afterTick(p, L, slotK) {
  const s = findSlot(p, slotK);
  if (s && slotProgress(p, viewDate, s).done && !L.at) L.at = viewDate === ymd(new Date()) ? hm() : s.time;
  L.u = now(); touch(p); render();
}

// ================== 기록 ==================
function renderRecords(p) {
  const today = ymd(new Date());
  const last = diffDays(p.start, today) < 0 ? null : today;
  let days = [];
  if (last) for (let d = last; diffDays(p.start, d) >= 0; d = addDays(d, -1)) { days.push(d); if (days.length > 400) break; }
  const progs = days.map((d) => ({ d, pr: dayProgress(p, d) }));
  const past = progs.filter((x) => x.d !== today);
  const avg = past.length ? Math.round(past.reduce((a, x) => a + x.pr.pct, 0) / past.length) : (progs[0] ? progs[0].pr.pct : 0);
  let streak = 0; for (const x of past) { if (x.pr.pct === 100) streak++; else break; }
  const w = weightSeries(p);
  let h = `<div class="card"><div class="stat">
    <div><b>${last ? 'D+' + (diffDays(p.start, today) + 1) : '-'}</b><span>진행일 / ${totalDays(p)}일</span></div>
    <div><b>${avg}%</b><span>평균 섭취율</span></div>
    <div><b>${streak}일</b><span>연속 100%</span></div></div></div>`;
  h += `<div class="card"><h3>체중 변화</h3>${w.length >= 2 ? changeLine(w, 'kg', true) + chartHtml('w', w, 'kg') : '<p class="muted">[오늘] 탭의 아침 체중이나 인바디 체중을 2번 이상 기록하면 그래프가 나와요.</p>'}</div>`;
  h += `<div class="card"><h3>날짜별 기록</h3>${days.length ? '<div class="daylist">' + progs.map(({ d, pr }) => {
    const C = p.cond[d] || {};
    return `<div class="dr" data-act="openDay" data-d="${d}"><div class="dt">${fmtD(d, false)}<small>${WD[pd(d).getDay()]} · D+${pr.ph.dayNo}</small></div>
      <div class="grow"><div class="muted" style="margin-bottom:4px">${esc(PHASES[pr.ph.phase].short)}${C.weight ? ' · ' + esc(C.weight) + 'kg' : ''}${(C.sym || []).length ? ' · ' + esc(C.sym.slice(0, 3).join(', ')) + (C.sym.length > 3 ? '…' : '') : ''}</div>
      <div class="mini"><i style="width:${pr.pct}%"></i></div></div><div class="pc">${pr.pct}%</div></div>`;
  }).join('') + '</div>' : '<p class="muted">아직 시작 전입니다.</p>'}</div>`;
  h += `<div class="card"><h3>데이터 내보내기 (엑셀)</h3><p class="muted">CSV 파일로 받아 엑셀에서 열 수 있어요.</p>
    <div class="btns"><button class="btn sm" data-act="csv" data-k="logs">섭취 기록</button><button class="btn sm" data-act="csv" data-k="cond">컨디션</button>
    <button class="btn sm" data-act="csv" data-k="inbody">인바디</button><button class="btn sm" data-act="csv" data-k="quantum">양자측정</button></div></div>`;
  return h;
}
function weightSeries(p) {
  const m = {};
  Object.entries(p.cond).forEach(([d, c]) => { if (c && c.weight) m[d] = +c.weight; });
  live(p.inbody).forEach((r) => { if (r.weight) m[r.date] = +r.weight; });
  return Object.keys(m).sort().map((d) => ({ x: d, y: m[d] }));
}
function live(map) { return Object.values(map || {}).filter((r) => r && !r.del).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)); }
function changeLine(s, unit, lowerGood) {
  const a = s[0].y, b = s[s.length - 1].y, d = +(b - a).toFixed(1);
  const cls = d === 0 ? '' : ((d < 0) === lowerGood ? 'dn' : 'up');
  return `<div class="row" style="margin-bottom:6px"><span class="muted grow">${fmtD(s[0].x, false)} ${a}${unit} → ${fmtD(s[s.length - 1].x, false)} ${b}${unit}</span>
    <span class="chg ${cls}">${d > 0 ? '▲ +' : d < 0 ? '▼ ' : ''}${d}${unit}</span></div>`;
}

// ---------- 차트 (단일 시리즈 선그래프 + 마우스/터치 툴팁) ----------
const CHARTS = {};
function chartHtml(id, s, unit) {
  CHARTS[id] = { s, unit };
  const W = 320, H = 150, L = 34, R = 10, T = 10, B = 22;
  const xs = s.map((p) => pd(p.x).getTime()), ys = s.map((p) => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs); if (x0 === x1) { x0 -= 86400000; x1 += 86400000; }
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * 0.15 || 1; y0 -= pad; y1 += pad;
  const X = (v) => L + (v - x0) / (x1 - x0) * (W - L - R), Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const pts = s.map((p, i) => ({ px: X(xs[i]), py: Y(p.y) }));
  CHARTS[id].pts = pts; CHARTS[id].W = W;
  let g = '';
  for (let i = 0; i <= 3; i++) { const v = y0 + (y1 - y0) * i / 3; const yy = Y(v); g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="ax" x="${L - 4}" y="${yy + 3}" text-anchor="end">${+v.toFixed(1)}</text>`; }
  g += `<text class="ax" x="${L}" y="${H - 6}">${fmtD(s[0].x, false)}</text><text class="ax" x="${W - R}" y="${H - 6}" text-anchor="end">${fmtD(s[s.length - 1].x, false)}</text>`;
  const path = pts.map((q, i) => (i ? 'L' : 'M') + q.px.toFixed(1) + ' ' + q.py.toFixed(1)).join(' ');
  const dots = pts.length <= 40 ? pts.map((q) => `<circle class="pt" cx="${q.px}" cy="${q.py}" r="4"/>`).join('') : '';
  return `<div class="chart" data-chart="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(unit)} 변화 그래프">${g}<path class="ln" d="${path}"/>${dots}
    <line class="hl hidden" y1="${T}" y2="${H - B}"/><circle class="pt hidden hc" r="5"/></svg><div class="tt hidden"></div></div>`;
}
function bindCharts() {
  document.querySelectorAll('[data-chart]').forEach((el) => {
    const c = CHARTS[el.dataset.chart]; if (!c) return;
    const svg = el.querySelector('svg'), tt = el.querySelector('.tt'), hl = el.querySelector('.hl'), hc = el.querySelector('.hc');
    const move = (ev) => {
      const r = svg.getBoundingClientRect(); const x = (ev.clientX - r.left) / r.width * c.W;
      let bi = 0; c.pts.forEach((q, i) => { if (Math.abs(q.px - x) < Math.abs(c.pts[bi].px - x)) bi = i; });
      const q = c.pts[bi], d = c.s[bi];
      hl.setAttribute('x1', q.px); hl.setAttribute('x2', q.px); hc.setAttribute('cx', q.px); hc.setAttribute('cy', q.py);
      [hl, hc, tt].forEach((e) => e.classList.remove('hidden'));
      tt.textContent = fmtD(d.x) + '  ' + d.y + c.unit;
      tt.style.left = (q.px / c.W * r.width) + 'px'; tt.style.top = (q.py / c.W * r.width) + 'px';
    };
    const out = () => [hl, hc, tt].forEach((e) => e.classList.add('hidden'));
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move); svg.addEventListener('pointerleave', out);
  });
}

// ================== 측정 ==================
function renderMeasure(p) {
  let h = `<div class="seg"><button class="${measureSeg === 'inbody' ? 'on' : ''}" data-act="seg" data-k="inbody">인바디</button>
    <button class="${measureSeg === 'quantum' ? 'on' : ''}" data-act="seg" data-k="quantum">양자측정</button></div>`;
  return h + (measureSeg === 'inbody' ? inbodyHtml(p) : quantumHtml(p));
}
const IB_LOWER = new Set(['weight', 'fat', 'fatPct', 'bmi', 'visceralArea', 'visceral', 'waist', 'ecw', 'abdFat', 'fmRA', 'fmLA', 'fmTR', 'fmRL', 'fmLL']);
const IB_HIGHER = new Set(['muscle', 'score', 'protein', 'bcm', 'phase', 'lmRA', 'lmLA', 'lmTR', 'lmRL', 'lmLL']);
const SEG = [['RA', '오른팔'], ['LA', '왼팔'], ['TR', '몸통'], ['RL', '오른다리'], ['LL', '왼다리']];
const has = (v) => v !== '' && v != null;
function inbodyHtml(p) {
  const rows = live(p.inbody);
  let h = `<div class="btns" style="margin-bottom:12px"><button class="btn pri grow" data-act="inbodyEdit">+ 인바디 측정 추가</button></div>`;
  if (!rows.length) return h + '<div class="card empty">아직 인바디 기록이 없어요.<br>결과지를 보면서 숫자를 옮겨 적으면 돼요.<br>시작 전 · 3주 후 · 매달 측정해 비교해 보세요.</div>';
  const series = (k) => rows.filter((r) => has(r[k])).map((r) => ({ x: r.date, y: +r[k] }));
  [['weight', '체중', 'kg', true], ['muscle', '골격근량', 'kg', false], ['fatPct', '체지방률', '%', true], ['visceralArea', '내장지방단면적', 'cm²', true]].forEach(([k, lb, u, lg]) => {
    const s = series(k); if (s.length >= 2) h += `<div class="card"><h3>${lb}</h3>${changeLine(s, u, lg)}${chartHtml('ib_' + k, s, u)}</div>`;
  });
  if (rows.length >= 2) {
    const a = rows[0], b = rows[rows.length - 1];
    const trs = INBODY_FIELDS.filter((f) => has(a[f.k]) && has(b[f.k])).map((f) => {
      const d = +(b[f.k] - a[f.k]).toFixed(2); const good = IB_LOWER.has(f.k) ? d < 0 : IB_HIGHER.has(f.k) ? d > 0 : null;
      const cls = d === 0 || good == null ? '' : good ? 'dn' : 'up';
      const lb = (f.g === 'segM' ? '근육 ' : f.g === 'segF' ? '지방 ' : '') + f.label;
      return `<tr><td>${esc(lb)}</td><td>${esc(a[f.k])}</td><td>${esc(b[f.k])}</td><td><span class="chg ${cls}">${d > 0 ? '+' : ''}${d}${f.unit}</span></td></tr>`;
    }).join('');
    if (trs) h += `<div class="card"><h3>처음 vs 최근</h3><table class="q"><tr><th>항목</th><th>${fmtD(a.date, false)}</th><th>${fmtD(b.date, false)}</th><th>변화</th></tr>${trs}</table>
      <p class="muted">초록 = 좋아진 방향, 주황 = 아쉬운 방향</p></div>`;
  }
  h += '<div class="card"><h3>측정 기록</h3>' + rows.slice().reverse().map((r) => {
    const seg = SEG.some(([s]) => has(r['lm' + s]) || has(r['fm' + s]));
    return `<div class="mrow"><div class="row"><b class="grow">${fmtD(r.date)}</b>
    <button class="btn sm ghost" data-act="inbodyEdit" data-id="${r.id}">수정</button></div>
    <div class="kv">${INBODY_FIELDS.filter((f) => (f.g === 'main' || f.g === 'comp') && has(r[f.k])).map((f) => `<span>${f.label} <b>${esc(r[f.k])}${f.unit}</b></span>`).join('')}</div>
    ${seg ? `<table class="q seg"><tr><th>부위</th><th>근육(kg)</th><th>체지방(kg)</th></tr>${SEG.map(([s, n]) => `<tr><td>${n}</td><td>${has(r['lm' + s]) ? esc(r['lm' + s]) : '-'}</td><td>${has(r['fm' + s]) ? esc(r['fm' + s]) : '-'}</td></tr>`).join('')}</table>` : ''}
    ${r.memo ? `<div class="muted" style="margin-top:4px">${esc(r.memo)}</div>` : ''}
    ${r.photo ? `<a href="${esc(r.photo)}" target="_blank" rel="noopener"><img class="photo" src="${esc(r.photoThumb || r.photo)}" alt="인바디 결과지"></a>` : ''}</div>`;
  }).join('') + '</div>';
  return h;
}
function inbodySheet(p, id) {
  const r = (id && p.inbody[id]) || { date: ymd(new Date()) };
  const field = (f) => `<div><label class="f">${f.label}${f.unit ? ' (' + f.unit + ')' : ''}</label>
      <input type="number" step="any" inputmode="decimal" class="ibF" data-k="${f.k}" value="${esc(r[f.k] == null ? '' : r[f.k])}"></div>`;
  const grp = (g) => `<div class="grid2">${INBODY_FIELDS.filter((f) => f.g === g).map(field).join('')}</div>`;
  const segOpen = SEG.some(([s]) => has(r['lm' + s]) || has(r['fm' + s]));
  openSheet(id ? '인바디 수정' : '인바디 측정 추가', `
    <label class="f">측정일</label><input type="date" id="ibDate" value="${esc(r.date)}">
    <p class="muted">결과지에 있는 숫자만 적으면 돼요. 빈칸은 저장되지 않아요.</p>
    <h4 class="sh">${INBODY_GROUPS.main}</h4>${grp('main')}
    <details class="ibx" ${['water', 'protein', 'mineral', 'ffm', 'ecw', 'abdFat', 'bcm', 'phase', 'bmr', 'ecwL'].some((k) => has(r[k])) ? 'open' : ''}><summary>${INBODY_GROUPS.comp}</summary>${grp('comp')}</details>
    <details class="ibx" ${segOpen ? 'open' : ''}><summary>부위별 분석 (근육 · 체지방)</summary>
      <h4 class="sh">${INBODY_GROUPS.segM}</h4>${grp('segM')}<h4 class="sh">${INBODY_GROUPS.segF}</h4>${grp('segF')}</details>
    <label class="f">메모</label><textarea id="ibMemo">${esc(r.memo || '')}</textarea>
    <label class="f">결과지 사진 (서버 연결 시)</label><input type="file" accept="image/*" id="ibPhoto" ${execUrl() ? '' : 'disabled'}>
    ${r.photo ? '<p class="muted">사진이 저장되어 있어요. 새로 고르면 바뀝니다.</p>' : ''}
    <div class="btns" style="margin-top:14px">${id ? `<button class="btn danger" data-act="inbodyDel" data-id="${id}">삭제</button>` : ''}
      <button class="btn pri grow" data-act="inbodySave" data-id="${id || ''}">저장</button></div>`);
}

// ---------- 양자측정 ----------
let qSel = null;
const qNorm = (s) => String(s || '').replace(/\([^)]*\)/g, '').replace(/[\s:：]/g, '');
const qDesc = (cat, item) => ((typeof QREF !== 'undefined' && QREF[cat]) || {})[qNorm(item)] || '';
const qLabel = (g) => g == null ? '참고' : g === 0 ? '정상' : (g > 0 ? '↑ ' : '↓ ') + QUANTUM_GRADES[Math.min(3, Math.abs(g))].label;
const qBadge = (g) => `<span class="gr ${g == null ? 'gn' : QUANTUM_GRADES[Math.min(3, Math.abs(g))].cls}">${qLabel(g)}</span>`;
const qItems = (r) => Object.entries(r.cats || {}).flatMap(([c, rows]) => rows.map((x) => ({ c, n: x[0], r: x[1], v: x[2], g: x[3] })));
function qCatSummary(rows) {
  const abn = rows.filter((x) => x[3] != null && x[3] !== 0);
  return { abn: abn.length, total: rows.length, max: abn.reduce((m, x) => Math.max(m, Math.abs(x[3])), 0) };
}
function qFind(r, c, n) { const rows = r && r.cats && r.cats[c]; return rows ? rows.find((x) => x[0] === n) : null; }

// 결과지(htm, EUC-KR) 한 개 읽기
async function readQuantumFile(file) {
  const buf = await file.arrayBuffer();
  let txt = new TextDecoder('euc-kr').decode(buf);
  if (!/보고서/.test(txt)) { const u = new TextDecoder('utf-8').decode(buf); if (/보고서/.test(u)) txt = u; }
  const doc = new DOMParser().parseFromString(txt, 'text/html');
  const all = (doc.body ? doc.body.textContent : '').replace(/\s+/g, ' ');
  const at = all.match(/(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})/);
  const meta = {
    name: (all.match(/이름:\s*(\S+)/) || [])[1] || '', sex: (all.match(/성별:\s*(\S+)/) || [])[1] || '',
    age: (all.match(/나이:\s*(\d+)/) || [])[1] || '', body: ((all.match(/체형:\s*(.+?)\s*검사/) || [])[1] || '').replace(/，/g, ', ').trim().slice(0, 40),
    date: at ? at[1] : '', time: at ? at[2] : ''
  };
  const no = +((file.name.match(/^(\d+)/) || [])[1] || 999);
  const cell = (td) => (td ? td.textContent : '').replace(/\s+/g, ' ').trim();
  if (/종합 보고서/.test(all.slice(0, 200))) {
    const rec = {}; let cat = '';
    doc.querySelectorAll('table.table tr').forEach((tr) => {
      const tds = tr.querySelectorAll('td'); if (!tds.length) return;
      if (tds[0].hasAttribute('rowspan')) cat = cell(tds[0]);
      const rt = [...tds].find((td) => td.getAttribute('width') === '200');
      if (cat && rt && cell(rt).replace(/ /g, '').trim()) rec[cat] = cell(rt);
    });
    return { kind: 'rec', meta, rec };
  }
  const m = all.match(/\(([^)]+)\)\s*분석 보고서/); if (!m) return null;
  const cat = m[1].trim(); if (cat === '신체성분') return { kind: 'skip', meta, cat };
  const tb = doc.querySelector('table.table'); if (!tb) return null;
  const rows = [];
  [...tb.querySelectorAll('tr')].slice(1).forEach((tr) => {
    const tds = tr.querySelectorAll('td'); if (tds.length < 3) return;
    const name = cell(tds[0]), range = cell(tds[1]), val = cell(tds[2]); if (!name) return;
    const img = tr.querySelector('img'); const code = img ? ((img.getAttribute('src') || '').match(/YC\d\d/) || [])[0] : null;
    const rm = range.match(/(-?[\d.]+)\s*-\s*(-?[\d.]+)/); const v = parseFloat(val);
    let g = null;
    if (code && code in QUANTUM_GIF) g = QUANTUM_GIF[code];
    else if (code && rm && !isNaN(v)) { const lo = Math.min(+rm[1], +rm[2]), hi = Math.max(+rm[1], +rm[2]); g = v < lo ? -1 : v > hi ? 1 : 0; }
    rows.push([name, range, val, g]);
  });
  return rows.length ? { kind: 'cat', meta, cat, no, rows } : null;
}
async function importQuantum(p, files) {
  if (!files.length) return;
  toast('결과지 읽는 중…');
  const res = [];
  for (const f of files) { try { const r = await readQuantumFile(f); if (r) res.push(r); } catch (e) { /* 다른 파일은 건너뜀 */ } }
  const use = res.filter((r) => r.kind === 'cat' || r.kind === 'rec');
  if (!use.length) { toast('양자측정 결과지(htm) 파일을 찾지 못했어요'); return; }
  const groups = {};
  use.forEach((r) => { const k = (r.meta.date || ymd(new Date())) + ' ' + (r.meta.time || ''); (groups[k] = groups[k] || []).push(r); });
  const names = [...new Set(use.map((r) => r.meta.name).filter(Boolean))];
  if (names.length && !names.includes(p.name) && !confirm(`결과지 이름(${names.join(', ')})이 현재 참가자(${p.name})와 달라요.\n${p.name} 님 기록으로 저장할까요?`)) return;
  let nCat = 0, nItem = 0, lastId = null;
  Object.entries(groups).forEach(([k, arr]) => {
    const [date, time] = k.split(' ');
    const old = live(p.quantum).find((r) => r.src === 'htm' && r.date === date && (r.time || '') === time);
    const r = old ? JSON.parse(JSON.stringify(old)) : { id: uid(), date, time, src: 'htm', cats: {}, rec: {}, items: {}, memo: '' };
    r.meta = Object.assign({}, r.meta, arr[0].meta); r.cats = r.cats || {}; r.rec = r.rec || {};
    arr.filter((x) => x.kind === 'cat').sort((a, b) => a.no - b.no).forEach((x) => { r.cats[x.cat] = x.rows; nCat++; nItem += x.rows.length; });
    arr.filter((x) => x.kind === 'rec').forEach((x) => Object.assign(r.rec, x.rec));
    // 분류 순서 정리 (결과지 순서)
    const order = (c) => { const i = QUANTUM_DEFAULT.indexOf(c); return i < 0 ? 999 : i; };
    r.cats = Object.fromEntries(Object.entries(r.cats).sort((a, b) => order(a[0]) - order(b[0])));
    r.items = {};
    Object.entries(r.cats).forEach(([c, rows]) => { const s = qCatSummary(rows); r.items[c] = { g: s.max, v: s.abn ? `이상 ${s.abn}/${s.total}` : `${s.total}항목 정상` }; });
    r.u = now(); p.quantum[r.id] = r; lastId = r.id;
  });
  qSel = lastId; touch(p); render();
  toast(nCat ? `${nCat}개 분류 · ${nItem}개 항목을 불러왔어요` : '전문가 제안을 불러왔어요');
}

function quantumHtml(p) {
  const rows = live(p.quantum);
  let h = `<div class="btns" style="margin-bottom:12px"><label class="btn pri grow" for="qFile">📂 결과지 파일 불러오기</label>
    <button class="btn" data-act="quantumEdit">+ 직접 입력</button>
    <input type="file" id="qFile" accept=".htm,.html,text/html" multiple hidden data-act-change="qFile"></div>`;
  if (!rows.length) return h + `<div class="card empty">아직 양자측정 기록이 없어요.<br><br>
    측정기에서 받은 결과지 파일(<b>01-혈류순환계.htm</b> ~ <b>54-월경주기.htm</b>, <b>양자 측정 종합 보고서.htm</b>)을<br>
    <b>한꺼번에 선택</b>하면 분류·항목별로 자동 정리돼요.<br><span class="muted">카톡으로 받은 파일은 휴대폰 [내 파일 › Download › KakaoTalk] 폴더에 있어요.</span></div>`;
  const det = rows.filter((r) => r.src === 'htm' && r.cats);
  if (det.length) {
    let si = det.findIndex((r) => r.id === qSel); if (si < 0) si = det.length - 1;
    const sel = det[si], prev = si > 0 ? det[si - 1] : null;
    const its = qItems(sel); const cnt = [0, 1, 2, 3].map((k) => its.filter((x) => x.g != null && Math.abs(x.g) === k).length);
    let better = 0, worse = 0;
    if (prev) its.forEach((x) => { const o = qFind(prev, x.c, x.n); if (o && o[3] != null && x.g != null) { const d = Math.abs(x.g) - Math.abs(o[3]); if (d < 0) better++; else if (d > 0) worse++; } });
    const M = sel.meta || {};
    h += `<div class="card"><div class="row"><h3 class="grow" style="margin:0">양자측정 결과</h3>
      ${det.length > 1 ? `<select data-act-change="qSel" style="width:auto">${det.map((r) => `<option value="${r.id}" ${r.id === sel.id ? 'selected' : ''}>${esc(r.date)}</option>`).join('')}</select>` : ''}</div>
      <p class="muted" style="margin:6px 0">${esc([M.name, M.sex, M.age ? M.age + '세' : '', M.body].filter(Boolean).join(' · '))}<br>검사 ${esc(sel.date)} ${esc(sel.time || '')} · ${Object.keys(sel.cats).length}개 분류 ${its.length}개 항목</p>
      <div class="kv">${QUANTUM_GRADES.map((G, i) => `<span><span class="gr ${G.cls}">${G.label}</span> <b>${cnt[i]}</b></span>`).join('')}</div>
      ${prev ? `<p class="muted" style="margin-top:8px">이전 측정(${fmtD(prev.date, false)})보다 좋아짐 <b style="color:var(--ok)">${better}</b> · 나빠짐 <b style="color:var(--warn)">${worse}</b></p>` : ''}</div>`;
    // 주의 항목
    const cats = Object.entries(sel.cats).filter(([, rs]) => qCatSummary(rs).abn);
    const itemRow = (c, x) => {
      const o = prev ? qFind(prev, c, x[0]) : null;
      const ch = o && o[3] != null && x[3] != null ? (Math.abs(x[3]) < Math.abs(o[3]) ? ' <span class="chg dn">좋아짐</span>' : Math.abs(x[3]) > Math.abs(o[3]) ? ' <span class="chg up">나빠짐</span>' : '') : '';
      return `<div class="qr" data-act="qItem" data-id="${sel.id}" data-c="${esc(c)}" data-n="${esc(x[0])}"><div class="grow"><div>${esc(x[0])}</div>
        <div class="muted">측정 <b>${esc(x[2])}</b> · 정상 ${esc(x[1])}${o ? ' · 이전 ' + esc(o[2]) : ''}</div></div><div class="qb">${qBadge(x[3])}${ch}</div></div>`;
    };
    h += `<div class="card"><h3>주의 항목 <small class="muted">${cnt[1] + cnt[2] + cnt[3]}개 · 누르면 설명</small></h3>${cats.length ? cats.map(([c, rs]) => `<div class="qcat"><div class="qch">${esc(c)}</div>
      ${rs.filter((x) => x[3] != null && x[3] !== 0).sort((a, b) => Math.abs(b[3]) - Math.abs(a[3])).map((x) => itemRow(c, x)).join('')}
      ${sel.rec && sel.rec[c] ? `<div class="qrec">💡 ${esc(sel.rec[c])}</div>` : ''}</div>`).join('') : '<p class="muted">모든 항목이 정상 범위예요 👏</p>'}</div>`;
    // 분류별 전체
    h += `<div class="card"><h3>분류별 전체 결과</h3>${Object.entries(sel.cats).map(([c, rs]) => { const s = qCatSummary(rs);
      return `<details class="qd"><summary><span class="grow">${esc(c)}</span>${s.abn ? `<span class="gr ${QUANTUM_GRADES[s.max].cls}">이상 ${s.abn}/${s.total}</span>` : `<span class="gr g0">정상 ${s.total}</span>`}</summary>
        ${rs.map((x) => itemRow(c, x)).join('')}</details>`; }).join('')}
      <p class="muted" style="margin-top:10px">※ 양자측정 결과는 참고용이며 의학적 진단이 아니에요. 걱정되는 항목은 병원 검사로 확인하세요.</p></div>`;
  }
  // 분류 단위 비교 (직접 입력 + 파일)
  if (rows.length > 1) {
    const first = rows[0], last = rows[rows.length - 1];
    const names = [...new Set(rows.flatMap((r) => Object.keys(r.items || {})))];
    const g = (r, n) => r.items && r.items[n];
    const gh = (x) => x && x.g !== '' && x.g != null ? `<span class="gr ${QUANTUM_GRADES[x.g].cls}">${QUANTUM_GRADES[x.g].label}</span>${x.v ? ' <span class="muted">' + esc(x.v) + '</span>' : ''}` : '<span class="muted">-</span>';
    let better = 0, worse = 0;
    const trs = names.map((n) => {
      const a = g(first, n), b = g(last, n); let ch = '';
      if (a && b && a.g !== '' && b.g !== '') { const d = b.g - a.g; if (d < 0) { better++; ch = '<span class="chg dn">▼ 개선</span>'; } else if (d > 0) { worse++; ch = '<span class="chg up">▲</span>'; } else ch = '<span class="muted">=</span>'; }
      return `<tr><td>${esc(n)}</td><td>${gh(a)}</td><td>${gh(b)}</td><td>${ch}</td></tr>`;
    }).join('');
    h += `<div class="card"><h3>첫 측정 vs 최근 측정 (분류별)</h3>
      <p class="muted">${fmtD(first.date)} → ${fmtD(last.date)} · 개선 <b style="color:var(--ok)">${better}</b>개 · 나빠짐 <b style="color:var(--warn)">${worse}</b>개</p>
      <table class="q"><tr><th>분류</th><th>${fmtD(first.date, false)}</th><th>${fmtD(last.date, false)}</th><th>변화</th></tr>${trs}</table></div>`;
  } else if (!det.length) {
    const r = rows[0];
    h += `<div class="card"><h3>측정 결과</h3><table class="q"><tr><th>분류</th><th>${fmtD(r.date, false)}</th></tr>${Object.entries(r.items || {}).map(([n, x]) =>
      `<tr><td>${esc(n)}</td><td>${x.g !== '' && x.g != null ? `<span class="gr ${QUANTUM_GRADES[x.g].cls}">${QUANTUM_GRADES[x.g].label}</span>` : ''} ${x.v ? '<span class="muted">' + esc(x.v) + '</span>' : ''}</td></tr>`).join('')}</table></div>`;
  }
  h += '<div class="card"><h3>측정 기록</h3>' + rows.slice().reverse().map((r) => {
    let cnt;
    if (r.cats) { const its = qItems(r); cnt = [0, 1, 2, 3].map((k) => its.filter((x) => x.g != null && Math.abs(x.g) === k).length); }
    else { const arr = Object.values(r.items || {}).filter((x) => x.g !== '' && x.g != null); cnt = [0, 1, 2, 3].map((k) => arr.filter((x) => +x.g === k).length); }
    return `<div class="mrow"><div class="row"><b class="grow">${fmtD(r.date)} <small class="muted">${r.cats ? '결과지 ' + Object.keys(r.cats).length + '개 분류' : '직접 입력'}</small></b>
      ${r.cats ? `<button class="btn sm ghost" data-act="qView" data-id="${r.id}">보기</button>` : ''}<button class="btn sm ghost" data-act="quantumEdit" data-id="${r.id}">수정</button></div>
    <div class="kv">${QUANTUM_GRADES.map((G, i) => `<span><span class="gr ${G.cls}">${G.label}</span> <b>${cnt[i]}</b></span>`).join('')}</div>
    ${r.memo ? `<div class="muted" style="margin-top:4px">${esc(r.memo)}</div>` : ''}
    ${r.photo ? `<a href="${esc(r.photo)}" target="_blank" rel="noopener"><img class="photo" src="${esc(r.photoThumb || r.photo)}" alt="양자측정 결과지"></a>` : ''}</div>`;
  }).join('') + '</div>';
  return h;
}
function quantumItemSheet(p, id, c, n) {
  const det = live(p.quantum).filter((r) => r.src === 'htm' && r.cats);
  const cur = p.quantum[id]; const x = qFind(cur, c, n); if (!x) return;
  const hist = det.map((r) => ({ r, x: qFind(r, c, n) })).filter((o) => o.x);
  const s = hist.filter((o) => !isNaN(parseFloat(o.x[2]))).map((o) => ({ x: o.r.date, y: parseFloat(o.x[2]) }));
  const desc = qDesc(c, n);
  openSheet(n, `<p class="muted" style="margin-top:0">${esc(c)}</p>
    <div class="row" style="gap:10px;align-items:center"><div class="grow"><div style="font-size:22px;font-weight:700">${esc(x[2])}</div><div class="muted">정상 범위 ${esc(x[1])}</div></div>${qBadge(x[3])}</div>
    ${s.length >= 2 ? chartHtml('qi', s, '') : ''}
    ${hist.length > 1 ? `<table class="q" style="margin-top:8px"><tr><th>측정일</th><th>측정값</th><th>결과</th></tr>${hist.slice().reverse().map((o) => `<tr><td>${esc(o.r.date)}</td><td>${esc(o.x[2])}</td><td>${qBadge(o.x[3])}</td></tr>`).join('')}</table>` : ''}
    <h4 class="sh">항목 설명</h4><div class="qdesc">${desc ? esc(desc).replace(/\n/g, '<br>') : '<span class="muted">이 항목은 결과지에 설명이 없어요.</span>'}</div>
    ${cur.rec && cur.rec[c] ? `<h4 class="sh">전문가 제안</h4><div class="qrec">💡 ${esc(cur.rec[c])}</div>` : ''}
    <p class="muted" style="margin-top:12px">※ 참고용 정보이며 진단이 아니에요.</p>`);
  bindCharts();
}
function quantumSheet(p, id) {
  const r = (id && p.quantum[id]) || { date: ymd(new Date()), items: {} };
  const isH = r.src === 'htm';
  const names = [...new Set([...(p.settings.quantumItems || QUANTUM_DEFAULT), ...Object.keys(r.items || {})])];
  openSheet(id ? '양자측정 수정' : '양자측정 직접 입력', `
    <label class="f">측정일</label><input type="date" id="qDate" value="${esc(r.date)}">
    ${isH ? '<p class="muted">결과지 파일로 불러온 기록이에요. 항목 값을 바꾸려면 파일을 다시 불러오면 돼요 (같은 검사시간이면 덮어써요).</p>' : `
    <p class="muted">분류별 결과를 고르세요. 수치가 있으면 함께 적어도 됩니다. 비워둔 항목은 저장되지 않아요.</p>
    <div class="qedit">${names.map((n) => { const x = (r.items || {})[n] || {}; return `<div class="qi"><span class="n">${esc(n)}</span>
      <select class="qG" data-n="${esc(n)}"><option value="">-</option>${QUANTUM_GRADES.map((G) => `<option value="${G.k}" ${String(x.g) === String(G.k) ? 'selected' : ''}>${G.label}</option>`).join('')}</select>
      <input type="text" class="qV" data-n="${esc(n)}" placeholder="수치" value="${esc(x.v || '')}"></div>`; }).join('')}</div>`}
    <label class="f">메모</label><textarea id="qMemo">${esc(r.memo || '')}</textarea>
    <label class="f">결과지 사진 (서버 연결 시)</label><input type="file" accept="image/*" id="qPhoto" ${execUrl() ? '' : 'disabled'}>
    ${r.photo ? '<p class="muted">사진이 저장되어 있어요. 새로 고르면 바뀝니다.</p>' : ''}
    <div class="btns" style="margin-top:14px">${id ? `<button class="btn danger" data-act="quantumDel" data-id="${id}">삭제</button>` : ''}
      <button class="btn pri grow" data-act="quantumSave" data-id="${id || ''}">저장</button></div>`);
}

// ================== 안내 ==================
function renderInfo() {
  return `<div class="info">${INFO.map((s) => `<details id="info-${s.id}"><summary>${esc(s.title)}</summary><div class="body">${s.html}
    <div class="share-row"><button class="btn sm" data-act="shareInfo" data-id="${s.id}">📤 이 내용 공유</button></div></div></details>`).join('')}
    <div class="card"><h3>앱 공유하기</h3><p class="muted">함께 하는 분께 이 앱 주소를 보내 주세요. 각자 자기 이름으로 기록하면 됩니다.</p>
    <button class="btn pri" data-act="shareApp">📤 앱 주소 공유</button></div>
    <p class="notice">${esc(DISCLAIMER)}</p></div>`;
}
async function shareText(title, text) {
  const url = location.href.split('#')[0].split('?')[0];
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(title + '\n\n' + text + '\n\n' + url); toast('복사했어요. 카톡에 붙여넣기 하세요'); } catch (e) { toast('공유를 지원하지 않는 브라우저입니다'); }
}
function htmlToText(html) {
  const d = document.createElement('div');
  d.innerHTML = html.replace(/<\/(tr|p|li|h4|dt|dd|div)>/g, '\n').replace(/<br\s*\/?>/g, '\n').replace(/<\/t[dh]>/g, ' | ');
  d.querySelectorAll('svg').forEach((s) => s.remove());
  return d.textContent.split('\n').map((l) => l.replace(/\s*\|\s*$/, '').trim()).filter(Boolean).join('\n');
}

// ================== 설정 ==================
// 시간대별 섭취 구성 편집
function cmpRow(k, dose) {
  return `<div class="ce-row row" data-k="${k}">${itemThumb(k, 'ex-pic')}<span class="grow">${esc(ITEMS[k].name)}</span>
    ${ITEMS[k].fixed ? '' : `<input type="text" class="ce-dose" style="width:64px" value="${esc(dose || '')}" placeholder="양"><span class="muted" style="width:28px">${esc(ITEMS[k].unit)}</span>`}
    <button class="btn sm ghost" data-act="ceDel" aria-label="빼기">✕</button></div>`;
}
function cmpSheet(p, ph, sk) {
  const s = slotsOf(p, ph).find((x) => x.k === sk); if (!s) return;
  const def = PHASES[ph].slots.find((x) => x.k === sk);
  openSheet(`${PHASES[ph].short} · ${s.label} 구성`, `
    <p class="muted" style="margin-top:0">기본(책자): ${def.items.map(([k, d]) => esc(ITEMS[k].name) + (d && !ITEMS[k].fixed ? ' ' + esc(d) + esc(ITEMS[k].unit) : '')).join(', ')}</p>
    <div id="ceList">${s.items.filter((i) => !i.extra).map((i) => cmpRow(i.k, i.dose)).join('')}</div>
    <div class="row" style="margin-top:10px;gap:8px"><select id="ceAddK" class="grow">${Object.keys(ITEMS).map((k) => `<option value="${k}">${esc(ITEMS[k].name)}</option>`).join('')}</select>
      <button class="btn sm" data-act="ceAdd">제품 추가</button></div>
    ${cmpTargets(ph, sk, true).length > 1 ? `<label class="row" style="margin-top:12px;gap:6px;font-size:14px"><input type="checkbox" id="ceBoth" ${ph.startsWith('week') ? 'checked' : ''}> ${ph.startsWith('week') ? '1주차·2~3주차의 같은 시간대에도 똑같이 적용' : '3일 리셋·유지 리셋에 똑같이 적용'}</label>` : ''}
    <p class="muted">추가구성(OSP·임팩트 등)은 설정의 [추가구성]에서 따로 정해요.</p>
    <div class="btns" style="margin-top:14px">${s.custom ? `<button class="btn ghost" data-act="ceReset" data-ph="${ph}" data-sk="${sk}">기본으로 되돌리기</button>` : ''}
      <button class="btn pri grow" data-act="ceSave" data-ph="${ph}" data-sk="${sk}">저장</button></div>`);
}
// 같은 시간대를 함께 바꿀 단계들
function cmpTargets(ph, sk, both) {
  if (!both) return [ph];
  const grp = ['week1', 'week23'].includes(ph) ? ['week1', 'week23'] : ['reset', 'mreset'].includes(ph) ? ['reset', 'mreset'] : [ph];
  // 2~3주차 점심(일반식)은 1주차 점심(쉐이크)과 다르므로 점심은 해당 단계만
  if (sk === 'lunch' && grp.length > 1 && grp[0] === 'week1') return [ph];
  return grp.filter((x) => PHASES[x].slots.some((s) => s.k === sk));
}
function renderSettings(p) {
  const segs = segments(p);
  let h = `<div class="card"><h3>👤 ${esc(p.name)} 님 정보</h3>${personFormHtml(p)}
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-act="savePerson">저장</button></div>
    <label class="f" style="margin-top:14px">진행 일정</label>
    <table class="q">${segs.map((s) => `<tr><td>${esc(PHASES[s.phase].name)}</td><td>${fmtD(addDays(p.start, s.from), false)} ~ ${fmtD(addDays(p.start, s.from + s.len - 1), false)}</td><td>${s.len}일</td></tr>`).join('')}</table></div>`;

  const perm = ('Notification' in window) ? Notification.permission : 'unsupported';
  const on = LS.get('cd_notify', false) && perm === 'granted';
  h += `<div class="card"><h3>🔔 알림</h3>
    <p class="muted">${perm === 'unsupported' ? '이 브라우저는 알림을 지원하지 않아요. 아이폰은 [홈 화면에 추가]한 앱에서 알림이 됩니다.' : '섭취 시간이 되면 알림을 보냅니다. 앱이 열려 있거나 백그라운드에 있을 때 동작해요.'}</p>
    <div class="btns"><button class="btn ${on ? 'ghost' : 'pri'}" data-act="notifyToggle" ${perm === 'unsupported' ? 'disabled' : ''}>${on ? '알림 끄기' : '알림 켜기'}</button>
      <button class="btn" data-act="notifyTest" ${on ? '' : 'disabled'}>테스트</button></div>
    <label class="f" style="margin-top:14px">앱을 꺼둬도 확실히 받으려면</label>
    <p class="muted" style="margin-top:0">섭취 일정을 휴대폰 캘린더에 알람으로 한 번에 등록합니다. (시간을 바꾼 뒤에는 다시 등록하세요)</p>
    <button class="btn" data-act="ics">📅 캘린더에 알림 등록</button></div>`;

  h += `<div class="card"><h3>⏰ 섭취 시간</h3><p class="muted">단계별 알림·표시 시간입니다. 생활 패턴에 맞게 바꾸세요.</p>
    ${[...new Set(segs.map((s) => s.phase))].map((ph) => `<label class="f"><b>${esc(PHASES[ph].name)}</b></label><div class="grid2">
      ${slotsOf(p, ph).map((s) => `<div class="row" style="margin-bottom:6px"><span class="grow" style="font-size:13px">${esc(s.label)}</span>
      <input type="time" style="width:110px" value="${esc(s.time)}" data-act-change="setTime" data-k="${ph}.${s.k}"></div>`).join('')}</div>`).join('')}</div>`;

  h += `<div class="card"><h3>🥄 섭취 제품 · 섭취량</h3><p class="muted">기본은 책자 기준이에요. 사람마다 다르면 시간대의 [수정]을 눌러 제품을 빼거나 더하고 양을 바꾸세요.</p>
    ${[...new Set(segs.map((s) => s.phase))].map((ph) => `<details class="qd" ${phaseOn(p, ymd(new Date())).phase === ph ? 'open' : ''}><summary><span class="grow">${esc(PHASES[ph].name)}</span>${slotsOf(p, ph).some((s) => s.custom) ? '<span class="tag">내 구성</span>' : ''}</summary>
      ${slotsOf(p, ph).map((s) => `<div class="cmp"><div class="grow"><b>${esc(s.label)}</b> <span class="muted">${esc(s.time)}</span>${s.custom ? ' <span class="tag">내 구성</span>' : ''}
        <div class="muted">${s.items.filter((i) => !i.extra).map((i) => esc(ITEMS[i.k].name) + (doseStr(i) ? ' ' + esc(doseStr(i)) : '')).join(', ')}</div></div>
        <button class="btn sm ghost" data-act="cmpEdit" data-ph="${ph}" data-sk="${s.k}">수정</button></div>`).join('')}</details>`).join('')}</div>`;

  const ex = extrasOf(p);
  const exSlots = baseSlots('week1');
  const addable = ITEM_IMG.filter((k) => !(k in ex));
  h += `<div class="card"><h3>➕ 추가구성 <small class="muted">사람마다 다름</small></h3>
    <p class="muted">먹는 제품을 켜고, 먹는 시간대를 고르세요. 3주 프로그램(1~3주차) 동안 그 시간대에 함께 표시되고 체크돼요.</p>
    ${Object.entries(ex).map(([k, e]) => `<div class="exr ${e.on ? 'on' : ''}">
      <div class="row" style="gap:8px">${itemThumb(k, 'ex-pic')}<label class="grow ex-nm"><input type="checkbox" ${e.on ? 'checked' : ''} data-act-change="exOn" data-k="${k}"> ${esc(ITEMS[k].name)}</label>
        <input type="text" style="width:56px" value="${esc(e.dose)}" placeholder="양" data-act-change="exDose" data-k="${k}"><span class="muted">${esc(ITEMS[k].unit)}</span></div>
      ${e.on ? `<div class="chips" style="margin-top:6px">${exSlots.map((s) => `<button class="chip ${e.slots.includes(s.k) ? 'on' : ''}" data-act="exSlot" data-k="${k}" data-s="${s.k}">${esc(s.label)}</button>`).join('')}</div>` : ''}</div>`).join('')}
    ${addable.length ? `<div class="row" style="margin-top:10px;gap:8px"><select id="exAdd" class="grow">${addable.map((k) => `<option value="${k}">${esc(ITEMS[k].name)}</option>`).join('')}</select>
      <button class="btn sm" data-act="exAdd">제품 추가</button></div>` : ''}</div>`;

  h += `<div class="card"><h3>🔬 양자측정 항목</h3><p class="muted">한 줄에 하나씩. 사용하는 측정기 결과지 항목에 맞게 고치세요.</p>
    <textarea id="qItems" rows="8">${esc((p.settings.quantumItems || QUANTUM_DEFAULT).join('\n'))}</textarea>
    <div class="btns" style="margin-top:8px"><button class="btn" data-act="saveQItems">항목 저장</button></div></div>`;

  const url = execUrl();
  h += `<div class="card"><h3>☁️ 서버 연결 (구글 시트)</h3>
    <p class="muted">${MEMBER_MODE ? '회원관리 구글 시트의 \'클린_\' 탭들에 사람별로 저장됩니다.' : url ? '연결됨 · 기록이 구글 시트에 사람별로 저장됩니다.' : '연결 안 됨 · 지금은 이 기기에만 저장됩니다.'}</p>
    ${MEMBER_MODE ? '' : `<label class="f">앱스크립트 웹앱 주소</label><input type="url" id="execUrl" value="${esc(LS.get('cd_exec', '') || '')}" placeholder="${esc(DEFAULT_EXEC_URL || 'https://script.google.com/macros/s/.../exec')}">`}
    <div class="btns" style="margin-top:8px">${MEMBER_MODE ? '' : '<button class="btn" data-act="saveExec">주소 저장</button>'}<button class="btn" data-act="syncNow" ${url ? '' : 'disabled'}>지금 동기화</button></div>
    <p class="muted" id="syncMsg">${esc(LS.get('cd_lastsync', '') ? '마지막 동기화: ' + LS.get('cd_lastsync', '') : '')}</p></div>`;

  h += `<div class="card"><h3>👥 참가자 관리</h3>
    <div class="btns"><button class="btn" data-act="people">참가자 바꾸기·추가</button>
    <button class="btn" data-act="adminSheet" ${url ? '' : 'disabled'}>전체 참가자 현황 (관리자)</button>
    <button class="btn danger" data-act="removePerson">이 기기에서 ${esc(p.name)} 삭제</button></div></div>
    <p class="muted" style="text-align:center">클린다이어트 체크 · GL 회원관리</p>`;
  return h;
}

// ================== 참가자 시트 ==================
function peopleSheet() {
  openSheet('참가자', people.map((p) => `<div class="plist-p ${p.id === curId ? 'on' : ''}" data-act="pick" data-id="${p.id}">
      <span class="avatar">${esc(p.name.slice(0, 1))}</span><div class="grow"><b>${esc(p.name)}</b><div class="muted">${fmtD(p.start, false)} 시작 · ${(() => { const ph = phaseOn(p, ymd(new Date())); return ph.before ? '시작 전' : 'D+' + ph.dayNo + ' ' + PHASES[ph.phase].short; })()}</div></div></div>`).join('') +
    `<div class="card" style="margin-top:12px"><h3>새 참가자 추가</h3>${personFormHtml(null)}
      <div class="btns" style="margin-top:12px"><button class="btn pri grow" data-act="addPerson">추가</button></div></div>
     <button class="btn ghost" style="width:100%" data-act="loadPersonSheet">다른 기기의 기록 불러오기</button>`);
}
function loadPersonSheet() {
  openSheet('기록 불러오기', `<p class="muted">다른 기기에서 저장한 이름과 PIN을 입력하세요. ${execUrl() ? '' : '<br><b>먼저 [설정 › 서버 연결]에 주소를 입력해야 합니다.</b>'}</p>
    ${execUrl() ? '' : `<label class="f">앱스크립트 웹앱 주소</label><input type="url" id="execUrl2" placeholder="https://script.google.com/macros/s/.../exec">`}
    <label class="f">이름</label><input type="text" id="ldName"><label class="f">PIN</label><input type="password" inputmode="numeric" id="ldPin">
    <div class="btns" style="margin-top:12px"><button class="btn pri grow" data-act="loadPerson">불러오기</button></div>`);
}
async function adminSheet() {
  openSheet('전체 참가자 현황', `<label class="f">관리자 비밀번호</label><input type="password" id="admPw">
    <div class="btns" style="margin-top:10px"><button class="btn pri" data-act="adminLoad">보기</button></div><div id="admOut" style="margin-top:12px"></div>`);
}

// ================== 이벤트 ==================
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act],[data-tab]'); if (!t) return;
  if (t.dataset.tab) { tab = t.dataset.tab; if (tab === 'today') viewDate = viewDate || ymd(new Date()); render(); window.scrollTo(0, 0); return; }
  const act = t.dataset.act, p = cur();
  if (act === 'closeSheetBg') { if (e.target === t) closeSheet(); return; }
  switch (act) {
    case 'closeSheet': closeSheet(); break;
    case 'people': if (MEMBER_MODE) { if (msess) accountSheet(); } else peopleSheet(); break;
    case 'mlogin': {
      const u2 = $('#execUrl2'); if (u2 && u2.value.trim()) LS.set('cd_exec', u2.value.trim());
      if (!execUrl()) { toast('서버 주소가 필요해요'); return; }
      const no = $('#mlNo').value.trim(), pw = $('#mlPw').value;
      if (!no || !pw) { toast('회원번호와 비밀번호를 입력하세요'); return; }
      t.disabled = true; t.textContent = '확인 중…';
      try { const r = await memberLogin(no, pw, $('#mlKeep').checked, true); toast(r.me.name + ' 님 환영해요'); }
      catch (err) { toast(err.message); t.disabled = false; t.textContent = '로그인'; }
      break;
    }
    case 'mRefresh': {
      if (!msess.pw) { toast('다시 로그인해 주세요'); memberLogout(); return; }
      closeSheet(); toast('불러오는 중…');
      try { await memberLogin(msess.no, msess.pw, msess.keep, false); toast('새로 불러왔어요'); } catch (err) { toast('실패: ' + err.message); }
      break;
    }
    case 'mLogout': closeSheet(); memberLogout(); break;
    case 'mFilter': mFilter = t.dataset.k; render(); break;
    case 'memInfo': memberInfoSheet(+t.dataset.i); break;
    case 'goTab': tab = t.dataset.k; viewDate = ymd(new Date()); render(); window.scrollTo(0, 0); break;
    case 'pick': curId = t.dataset.id; savePeople(); closeSheet(); viewDate = ymd(new Date()); render(); break;
    case 'addPerson': {
      const f = readPersonForm(t.closest('.card')); if (!f) return;
      if (people.some((x) => x.name === f.name) && !confirm(f.name + ' 님이 이미 있어요. 그래도 추가할까요?')) return;
      const np = newPerson(f.name, f.start, f.pin); np.parts = f.parts; np.memberNo = f.memberNo || '';
      if (MEMBER_MODE && msess) { np.memberNo = msess.no; msess.pid = np.id; LS.set('cd_msess', msess); }
      people.push(np); curId = np.id; touch(np);
      closeSheet(); tab = 'today'; viewDate = ymd(new Date()); render(); toast(f.name + ' 님 등록 완료'); break;
    }
    case 'savePerson': {
      const f = readPersonForm(t.closest('.card')); if (!f) return; Object.assign(p, f); p.pu = now(); touch(p); render(); toast('저장했어요'); break;
    }
    case 'removePerson':
      if (!confirm(p.name + ' 님의 기록을 이 기기에서 지울까요?\n(서버에 저장된 기록은 남아 있어 다시 불러올 수 있어요)')) return;
      people = people.filter((x) => x.id !== p.id); curId = people[0] && people[0].id; savePeople(); render(); break;
    case 'loadPersonSheet': loadPersonSheet(); break;
    case 'loadPerson': {
      const u2 = $('#execUrl2'); if (u2 && u2.value.trim()) LS.set('cd_exec', u2.value.trim());
      if (!execUrl()) { toast('서버 주소가 필요해요'); return; }
      const name = $('#ldName').value.trim(), pin = $('#ldPin').value.trim(); if (!name) { toast('이름을 입력하세요'); return; }
      try {
        const r = await api('load', { name, pin });
        if (!r.people || !r.people.length) { toast('일치하는 기록이 없어요 (이름/PIN 확인)'); return; }
        r.people.forEach((rp) => { const i = people.findIndex((x) => x.id === rp.id); if (i >= 0) people[i] = merge(people[i], rp); else people.push(rp); curId = rp.id; });
        savePeople(); closeSheet(); tab = 'today'; render(); toast('불러왔어요');
      } catch (err) { toast('불러오기 실패: ' + err.message); }
      break;
    }
    case 'day': viewDate = addDays(viewDate, +t.dataset.n); render(); break;
    case 'goToday': viewDate = ymd(new Date()); render(); break;
    case 'openDay': viewDate = t.dataset.d; tab = 'today'; render(); window.scrollTo(0, 0); break;
    case 'tick': {
      const L = getLog(p, t.dataset.slot); const k = t.dataset.item;
      L.t = L.t || {};
      if (L.items[k]) { delete L.items[k]; delete L.t[k]; } else { L.items[k] = 1; L.t[k] = tickTime(p, t.dataset.slot); }
      const s0 = findSlot(p, t.dataset.slot); if (s0 && !slotProgress(p, viewDate, s0).done) L.at = '';
      afterTick(p, L, t.dataset.slot); break;
    }
    case 'allDone': {
      const s = findSlot(p, t.dataset.slot); const L = getLog(p, t.dataset.slot); const tm = tickTime(p, t.dataset.slot);
      L.t = L.t || {};
      s.items.forEach((i) => { if (!L.items[i.k]) { L.items[i.k] = 1; L.t[i.k] = tm; } });
      L.at = tm;
      afterTick(p, L, t.dataset.slot); toast(s.label + ' ' + tm + ' 먹음으로 기록했어요 👏'); break;
    }
    case 'chip': {
      const L = getLog(p, t.dataset.slot); const c = t.dataset.c;
      L.chips = L.chips.includes(c) ? L.chips.filter((x) => x !== c) : L.chips.concat(c); L.u = now(); touch(p); render(); break;
    }
    case 'sym': {
      const C = p.cond[viewDate] = p.cond[viewDate] || {}; const s = t.dataset.s; C.sym = C.sym || [];
      C.sym = C.sym.includes(s) ? C.sym.filter((x) => x !== s) : C.sym.concat(s); C.u = now(); touch(p); render(); break;
    }
    case 'csv': exportCsv(p, t.dataset.k); break;
    case 'seg': measureSeg = t.dataset.k; render(); break;
    case 'inbodyEdit': inbodySheet(p, t.dataset.id); break;
    case 'inbodySave': {
      const id = t.dataset.id || uid(); const old = p.inbody[id] || {};
      const r = { id, date: $('#ibDate').value || ymd(new Date()), memo: $('#ibMemo').value.trim(), photo: old.photo || '', photoThumb: old.photoThumb || '', u: now() };
      let any = false; document.querySelectorAll('.ibF').forEach((i) => { if (i.value !== '') { r[i.dataset.k] = +i.value; any = true; } });
      const file = $('#ibPhoto') && $('#ibPhoto').files[0];
      if (!any && !file) { toast('측정값을 하나 이상 입력하세요'); return; }
      if (file) {
        t.disabled = true; t.textContent = '사진 올리는 중…';
        try { const data = await shrinkImage(file); const up = await api('photo', { id: p.id, pin: p.pin, name: p.name + '_인바디_' + r.date, data }); r.photo = up.url; r.photoThumb = up.thumb; }
        catch (err) { toast('사진 업로드 실패: ' + err.message); t.disabled = false; t.textContent = '저장'; return; }
      }
      p.inbody[id] = r; touch(p); closeSheet(); render(); toast('인바디 저장'); break;
    }
    case 'inbodyDel': if (!confirm('이 측정을 삭제할까요?')) return; p.inbody[t.dataset.id] = { id: t.dataset.id, del: 1, u: now() }; touch(p); closeSheet(); render(); break;
    case 'quantumEdit': quantumSheet(p, t.dataset.id); break;
    case 'quantumSave': {
      const id = t.dataset.id || uid(); const old = p.quantum[id] || {};
      const r = old.src === 'htm' ? Object.assign({}, old, { date: $('#qDate').value || old.date, memo: $('#qMemo').value.trim(), u: now() })
        : { id, date: $('#qDate').value || ymd(new Date()), memo: $('#qMemo').value.trim(), items: {}, photo: old.photo || '', photoThumb: old.photoThumb || '', u: now() };
      if (old.src !== 'htm') document.querySelectorAll('.qG').forEach((s) => { const n = s.dataset.n; const v = document.querySelector('.qV[data-n="' + CSS.escape(n) + '"]').value.trim(); if (s.value !== '' || v) r.items[n] = { g: s.value === '' ? '' : +s.value, v }; });
      const file = $('#qPhoto') && $('#qPhoto').files[0];
      if (!Object.keys(r.items).length && !file && !r.memo) { toast('결과를 하나 이상 입력하세요'); return; }
      if (file) {
        t.disabled = true; t.textContent = '사진 올리는 중…';
        try { const data = await shrinkImage(file); const up = await api('photo', { id: p.id, pin: p.pin, name: p.name + '_' + r.date, data }); r.photo = up.url; r.photoThumb = up.thumb; }
        catch (err) { toast('사진 업로드 실패: ' + err.message); t.disabled = false; t.textContent = '저장'; return; }
      }
      p.quantum[id] = r; touch(p); closeSheet(); render(); toast('양자측정 저장'); break;
    }
    case 'cmpEdit': cmpSheet(p, t.dataset.ph, t.dataset.sk); break;
    case 'ceDel': t.closest('.ce-row').remove(); break;
    case 'ceAdd': { const k = $('#ceAddK').value; if (document.querySelector('#ceList .ce-row[data-k="' + k + '"]')) { toast('이미 있는 제품이에요'); return; } $('#ceList').insertAdjacentHTML('beforeend', cmpRow(k, '')); break; }
    case 'ceSave': case 'ceReset': {
      const ph = t.dataset.ph, sk = t.dataset.sk; const both = $('#ceBoth') ? $('#ceBoth').checked : false;
      const list = [...document.querySelectorAll('#ceList .ce-row')].map((r) => [r.dataset.k, r.querySelector('.ce-dose') ? r.querySelector('.ce-dose').value.trim() : '']);
      if (t.dataset.act === 'ceSave' && !list.length) { toast('제품을 하나 이상 넣어 주세요'); return; }
      p.settings.custom = p.settings.custom || {};
      cmpTargets(ph, sk, both).forEach((x) => { if (t.dataset.act === 'ceReset') delete p.settings.custom[x + '.' + sk]; else p.settings.custom[x + '.' + sk] = list.map((a) => a.slice()); });
      p.settings.u = now(); touch(p); closeSheet(); render(); toast(t.dataset.act === 'ceReset' ? '기본으로 되돌렸어요' : '섭취 구성을 저장했어요'); break;
    }
    case 'exSlot': {
      const ex = extrasOf(p); const e = ex[t.dataset.k]; const s = t.dataset.s;
      e.slots = e.slots.includes(s) ? e.slots.filter((x) => x !== s) : e.slots.concat(s);
      p.settings.extras = Object.assign({}, p.settings.extras, { [t.dataset.k]: e }); p.settings.u = now(); touch(p); render(); break;
    }
    case 'exAdd': { const k = $('#exAdd').value; p.settings.extras = Object.assign({}, p.settings.extras, { [k]: Object.assign(extrasOf(p)[k] || { dose: '', slots: ['lunch', 'dinner'] }, { on: true }) }); p.settings.u = now(); touch(p); render(); break; }
    case 'qView': qSel = t.dataset.id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); break;
    case 'qItem': quantumItemSheet(p, t.dataset.id, t.dataset.c, t.dataset.n); break;
    case 'quantumDel': if (!confirm('이 측정을 삭제할까요?')) return; p.quantum[t.dataset.id] = { id: t.dataset.id, del: 1, u: now() }; touch(p); closeSheet(); render(); break;
    case 'shareInfo': { const s = INFO.find((x) => x.id === t.dataset.id); shareText('[클린다이어트] ' + s.title, htmlToText(s.html)); break; }
    case 'shareApp': shareText('클린다이어트 체크', '클린다이어트 섭취 체크 앱이에요. 내 이름으로 등록하고 먹은 시간을 체크해 보세요!'); break;
    case 'notifyToggle': {
      if (LS.get('cd_notify', false) && Notification.permission === 'granted') { LS.set('cd_notify', false); render(); toast('알림을 껐어요'); return; }
      const r = await Notification.requestPermission();
      if (r === 'granted') { LS.set('cd_notify', true); toast('알림을 켰어요'); } else toast('브라우저 설정에서 알림을 허용해 주세요');
      render(); break;
    }
    case 'notifyTest': notify('🥗 알림 테스트', '섭취 시간이 되면 이렇게 알려드려요.', 'test'); break;
    case 'ics': downloadIcs(p); break;
    case 'saveQItems': p.settings.quantumItems = $('#qItems').value.split('\n').map((s) => s.trim()).filter(Boolean); p.settings.u = now(); touch(p); toast('항목 저장'); break;
    case 'saveExec': LS.set('cd_exec', $('#execUrl').value.trim()); render(); if (execUrl()) syncAll(true); else toast('저장했어요'); break;
    case 'syncNow': syncAll(true); break;
    case 'adminSheet': adminSheet(); break;
    case 'adminLoad': {
      const out = $('#admOut'); out.innerHTML = '<p class="muted">불러오는 중…</p>';
      try {
        const r = await api('admin', { pw: $('#admPw').value });
        out.innerHTML = r.rows.length ? `<table class="q"><tr><th>이름</th><th>진행</th><th>최근7일</th><th>체중</th></tr>${r.rows.map((x) => {
          const ph = x.start ? phaseOn({ start: x.start, parts: x.parts || { reset: 1, w3: 1, m3: 1 } }, ymd(new Date())) : { before: true };
          return `<tr><td><b>${esc(x.name)}</b><div class="muted">최근 체크 ${esc(x.lastLog || '-')}</div></td><td>${ph.before ? '시작 전' : 'D+' + ph.dayNo + '<div class="muted">' + esc(PHASES[ph.phase].short) + '</div>'}</td>
            <td>${x.rate7 == null || x.rate7 === '' ? '-' : x.rate7 + '%'}</td><td>${x.w0 !== '' && x.w0 != null ? esc(x.w0) + '→' + esc(x.w1) : '-'}</td></tr>`;
        }).join('')}</table><p class="muted">자세한 기록은 구글 시트에서 볼 수 있어요.</p>` : '<p class="muted">참가자가 없어요.</p>';
      } catch (err) { out.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
      break;
    }
  }
});
document.addEventListener('click', (e) => { const l = e.target.closest('label.chip'); if (l) setTimeout(() => l.classList.toggle('on', l.querySelector('input').checked)); });
document.addEventListener('change', (e) => {
  const t = e.target.closest('[data-act-change]'); if (!t) return; const p = cur(); if (!p) return;
  const v = t.value;
  switch (t.dataset.actChange) {
    case 'slotTime': { const L = getLog(p, t.dataset.slot); L.at = v; L.u = now(); touch(p); render(); break; }
    case 'slotMemo': { const L = getLog(p, t.dataset.slot); L.memo = v.trim(); L.u = now(); touch(p); break; }
    case 'condWeight': case 'condLevel': case 'condMemo': {
      const C = p.cond[viewDate] = p.cond[viewDate] || {};
      C[{ condWeight: 'weight', condLevel: 'level', condMemo: 'memo' }[t.dataset.actChange]] = t.dataset.actChange === 'condWeight' ? (v === '' ? '' : +v) : v.trim();
      C.u = now(); touch(p); break;
    }
    case 'exOn': case 'exDose': {
      const e = extrasOf(p)[t.dataset.k];
      if (t.dataset.actChange === 'exOn') e.on = t.checked; else e.dose = v.trim();
      p.settings.extras = Object.assign({}, p.settings.extras, { [t.dataset.k]: e }); p.settings.u = now(); touch(p); if (t.dataset.actChange === 'exOn') render(); break;
    }
    case 'qFile': { const fs = [...t.files]; t.value = ''; importQuantum(p, fs); break; }
    case 'qSel': qSel = v; render(); break;
    case 'setTime': p.settings.times = p.settings.times || {}; p.settings.times[t.dataset.k] = v; p.settings.u = now(); touch(p); break;
    case 'setDose': p.settings.doses = p.settings.doses || {}; if (v.trim()) p.settings.doses[t.dataset.k] = v.trim(); else delete p.settings.doses[t.dataset.k]; p.settings.u = now(); touch(p); break;
  }
});

// ================== 내보내기 ==================
function csvDownload(name, rows) {
  const s = '﻿' + rows.map((r) => r.map((c) => { c = String(c == null ? '' : c); return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([s], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function exportCsv(p, k) {
  const fn = p.name + '_' + { logs: '섭취기록', cond: '컨디션', inbody: '인바디', quantum: '양자측정' }[k] + '_' + ymd(new Date()) + '.csv';
  if (k === 'logs') {
    const rows = [['이름', '날짜', '일차', '단계', '시간대', '예정시각', '먹은시각', '먹은 항목', '안 먹은 항목', '먹은 방법', '메모']];
    for (let d = p.start; diffDays(d, ymd(new Date())) >= 0; d = addDays(d, 1)) {
      const ph = phaseOn(p, d);
      slotsOf(p, ph.phase).forEach((s) => {
        const L = logOf(p, d, s.k) || {}; const it = L.items || {};
        rows.push([p.name, d, ph.dayNo, PHASES[ph.phase].name, s.label, s.time, L.at || '',
          s.items.filter((i) => it[i.k]).map((i) => ITEMS[i.k].name + (doseStr(i) ? ' ' + doseStr(i) : '')).join(' / '),
          s.items.filter((i) => !i.opt && !it[i.k]).map((i) => ITEMS[i.k].name).join(' / '), (L.chips || []).join(', '), L.memo || '']);
      });
    }
    csvDownload(fn, rows);
  } else if (k === 'cond') {
    csvDownload(fn, [['이름', '날짜', '아침체중', '컨디션', '증상', '메모']].concat(Object.keys(p.cond).sort().map((d) => { const c = p.cond[d]; return [p.name, d, c.weight || '', c.level || '', (c.sym || []).join(', '), c.memo || '']; })));
  } else if (k === 'inbody') {
    csvDownload(fn, [['이름', '측정일'].concat(INBODY_FIELDS.map((f) => f.label + (f.unit ? '(' + f.unit + ')' : '')), ['메모'])].concat(live(p.inbody).map((r) => [p.name, r.date].concat(INBODY_FIELDS.map((f) => r[f.k]), [r.memo]))));
  } else {
    const out = [['이름', '측정일', '검사시각', '분류', '항목', '정상범위', '측정값', '결과']];
    live(p.quantum).forEach((r) => {
      if (r.cats) Object.entries(r.cats).forEach(([c, rs]) => rs.forEach((x) => out.push([p.name, r.date, r.time || '', c, x[0], x[1], x[2], qLabel(x[3])])));
      else Object.entries(r.items || {}).forEach(([n, x]) => out.push([p.name, r.date, '', n, '', '', x.v || '', x.g !== '' && x.g != null ? QUANTUM_GRADES[x.g].label : '']));
    });
    csvDownload(fn, out);
  }
}

// 휴대폰 캘린더(.ics) — 오늘부터 프로그램 끝까지 섭취 시간마다 알람
function downloadIcs(p) {
  const today = ymd(new Date()); const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CleanDiet//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:클린다이어트 ' + p.name];
  let n = 0;
  segments(p).forEach((sg, si) => {
    let from = addDays(p.start, sg.from), len = sg.len;
    const skip = diffDays(from, today); if (skip >= len) return; if (skip > 0) { from = today; len -= skip; }
    slotsOf(p, sg.phase).forEach((s) => {
      const items = s.items.filter((i) => !i.opt).map((i) => ITEMS[i.k].name + (doseStr(i) ? ' ' + doseStr(i) : '')).join(', ');
      const dt = from.replace(/-/g, '') + 'T' + s.time.replace(':', '') + '00';
      const end = new Date(pd(from).getTime() + (toMin(s.time) + 10) * 60000); const de = ymd(end).replace(/-/g, '') + 'T' + hm(end).replace(':', '') + '00';
      lines.push('BEGIN:VEVENT', 'UID:cd-' + p.id + '-' + si + '-' + s.k + '-' + stamp + '@cleandiet', 'DTSTAMP:' + stamp, 'DTSTART:' + dt, 'DTEND:' + de,
        'RRULE:FREQ=DAILY;COUNT=' + len, icsText('SUMMARY:🥗 ' + s.label + ' (' + PHASES[sg.phase].short + ')'), icsText('DESCRIPTION:' + items),
        'BEGIN:VALARM', 'ACTION:DISPLAY', icsText('DESCRIPTION:' + s.label + ' 섭취 시간'), 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
      n++;
    });
  });
  lines.push('END:VCALENDAR');
  if (!n) { toast('남은 일정이 없어요'); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' }));
  a.download = '클린다이어트_' + p.name + '.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('받은 파일을 열어 캘린더에 추가하세요');
}
function icsText(s) { s = s.replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n'); const out = []; while (s.length > 24) { out.push(s.slice(0, 24)); s = ' ' + s.slice(24); } /* 한글 3바이트: 75바이트 이내로 줄 나눔 */ out.push(s); return out.join('\r\n'); }

// ================== 알림 ==================
async function notify(title, body, tag) {
  toast(title + ' — ' + body);
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) reg.showNotification(title, { body, tag, icon: 'icon-192.png?v=1', badge: 'favicon-64.png?v=1', renotify: true, data: { url: location.href.split('#')[0] } });
    else new Notification(title, { body, tag, icon: 'icon-192.png?v=1' });
  } catch (e) { /* 무시 */ }
}
function checkReminders() {
  if (!LS.get('cd_notify', false)) return;
  const d = ymd(new Date()), m = toMin(hm()); const sent = LS.get('cd_sent', {});
  Object.keys(sent).forEach((k) => { if (!k.startsWith(d)) delete sent[k]; });
  people.forEach((p) => {
    const ph = phaseOn(p, d); if (ph.before) return;
    slotsOf(p, ph.phase).forEach((s) => {
      const key = d + '|' + p.id + '|' + s.k, t = toMin(s.time);
      if (m >= t && m < t + 30 && !sent[key] && !slotProgress(p, d, s).done) {
        sent[key] = 1;
        notify('🥗 ' + (people.length > 1 ? p.name + ' · ' : '') + s.label + ' 섭취 시간', s.items.filter((i) => !i.opt).map((i) => ITEMS[i.k].name + (doseStr(i) ? ' ' + doseStr(i) : '')).join(', '), key);
      }
    });
  });
  LS.set('cd_sent', sent);
}

// ================== 서버 동기화 ==================
// 회원 모드(회원관리 안)에서는 항상 회원관리 서버를 씀 (예전 단독 앱에서 저장한 주소는 무시)
function execUrl() { return ((MEMBER_MODE ? '' : LS.get('cd_exec', '')) || DEFAULT_EXEC_URL || '').trim(); }
async function api(action, data) {
  const url = execUrl(); if (!url) throw new Error('서버 주소가 없습니다');
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action }, data)) });
  const j = await res.json(); if (!j.ok) throw new Error(j.error || '서버 오류'); return j;
}
function mergeMap(a = {}, b = {}) { const o = Object.assign({}, a); Object.keys(b).forEach((k) => { if (!o[k] || (b[k] && (b[k].u || 0) > (o[k].u || 0))) o[k] = b[k]; }); return o; }
function merge(a, b) {
  const base = (b.pu || 0) > (a.pu || 0) ? b : a;
  return {
    id: a.id, name: base.name, start: base.start, pin: base.pin, parts: base.parts, pu: base.pu, memberNo: base.memberNo || a.memberNo || b.memberNo || '',
    settings: ((b.settings && b.settings.u) || 0) > ((a.settings && a.settings.u) || 0) ? b.settings : a.settings,
    logs: mergeMap(a.logs, b.logs), cond: mergeMap(a.cond, b.cond), inbody: mergeMap(a.inbody, b.inbody), quantum: mergeMap(a.quantum, b.quantum)
  };
}
function summary(p) {
  const today = ymd(new Date()); let tot = 0, n = 0;
  for (let i = 1; i <= 7; i++) { const d = addDays(today, -i); if (diffDays(p.start, d) < 0) break; tot += dayProgress(p, d).pct; n++; }
  const w = weightSeries(p); const ph = phaseOn(p, today);
  const lastLog = Object.keys(p.logs).filter((k) => Object.keys(p.logs[k].items || {}).length).sort().pop();
  return { rate7: n ? Math.round(tot / n) : null, today: ph.before ? null : dayProgress(p, today).pct, stage: ph.before ? '시작 전' : 'D+' + ph.dayNo + ' ' + PHASES[ph.phase].short,
    lastLog: lastLog ? lastLog.replace('|', ' ') : '', w0: w.length ? w[0].y : '', w1: w.length ? w[w.length - 1].y : '',
    memberNo: p.memberNo || '', parts: p.parts, end: addDays(p.start, Math.max(1, totalDays(p)) - 1) };
}
let syncTimer = null, syncing = false;
function setDot(s) { const d = $('#syncDot'); d.className = s || ''; }
function scheduleSync() { if (!execUrl()) return; clearTimeout(syncTimer); syncTimer = setTimeout(() => syncAll(false), 1500); setDot('busy'); }
async function syncAll(manual) {
  if (!execUrl()) { setDot(''); return; }
  if (syncing) { scheduleSync(); return; }
  syncing = true; setDot('busy');
  try {
    for (const p of people.slice()) {
      const sent = JSON.parse(JSON.stringify(p)); delete sent.dirty;
      sent.sum = summary(p); // 관리자 현황용 요약
      const r = await api('save', { person: sent });
      const i = people.findIndex((x) => x.id === p.id); if (i < 0) continue;
      const stillDirtyAfter = people[i] !== p || JSON.stringify(Object.assign({}, people[i], { dirty: 0 })) !== JSON.stringify(Object.assign({}, sent, { dirty: 0 }));
      people[i] = merge(people[i], r.person); if (stillDirtyAfter) people[i].dirty = 1;
    }
    savePeople(); setDot('ok');
    const t = new Date(); LS.set('cd_lastsync', ymd(t) + ' ' + hm(t));
    if (manual) { toast('동기화 완료'); render(); }
    else if (!document.querySelector('#main textarea:focus, #main input:focus')) render();
  } catch (e) {
    setDot('err'); if (manual) toast('동기화 실패: ' + e.message);
  } finally { syncing = false; }
}

// 사진 줄이기 (긴 변 1400px, JPEG)
function shrinkImage(file) {
  return new Promise((ok, no) => {
    const img = new Image(); img.onload = () => {
      const k = Math.min(1, 1400 / Math.max(img.width, img.height)); const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL('image/jpeg', 0.75)); URL.revokeObjectURL(img.src);
    }; img.onerror = () => no(new Error('사진을 읽을 수 없어요')); img.src = URL.createObjectURL(file);
  });
}

// ================== 시작 ==================
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
// 회원 목록 검색 (입력할 때마다 목록만 다시 그림)
document.addEventListener('input', (e) => { if (e.target.id === 'mQ') { mQuery = e.target.value; const l = $('#mList'); if (l) l.innerHTML = memberListHtml(); } });
// 회원 모드: 로그인 상태면 시작할 때 진행 중 여부 확인 → 섭취 화면 / 회원 목록
// 회원관리 앱에서 [클린다이어트 열기]로 들어온 경우: 회원관리에 로그인한 계정으로 자동 로그인
// (회원관리 app/index.html 이 로그인할 때 이 탭의 sessionStorage 'gl_login' 에 넣어 둠)
let glLogin = null;
try { glLogin = JSON.parse(sessionStorage.getItem('gl_login') || 'null'); } catch (e) {}
if (MEMBER_MODE && glLogin && glLogin.id && glLogin.pw && (!msess || msess.no !== glLogin.id)) {
  msess = null;
  memberLogin(glLogin.id, glLogin.pw, !!glLogin.keep, true).catch((err) => toast('자동 로그인 실패: ' + err.message));
} else if (MEMBER_MODE && msess) {
  const p0 = cur(); tab = p0 && phaseOn(p0, ymd(new Date())).dayNo > 0 && !phaseOn(p0, ymd(new Date())).after ? 'today' : 'members';
  if (msess.pw) memberLogin(msess.no, msess.pw, true, false).catch((err) => { if (/맞지 않/.test(err.message)) { toast('다시 로그인해 주세요'); memberLogout(); } });
}
render();
setInterval(checkReminders, 30000); setTimeout(checkReminders, 3000);
// 자정이 지나면 '오늘' 갱신, 화면 복귀 시 동기화
let lastDay = ymd(new Date());
setInterval(() => { const d = ymd(new Date()); if (d !== lastDay) { if (viewDate === lastDay) viewDate = d; lastDay = d; render(); } }, 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkReminders(); syncAll(false); } });
syncAll(false);
