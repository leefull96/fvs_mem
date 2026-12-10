import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  createUserWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  collection, query, where, getDocs, serverTimestamp, writeBatch, deleteField
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, EMAIL_DOMAIN, OPTIONS, DEFAULT_DB } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

/* ---------- 유틸 ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const won = n => (Number(n) || 0).toLocaleString("ko-KR");
const toNum = v => Number(String(v ?? "").replace(/[^0-9.-]/g, "")) || 0;
const digits = v => String(v ?? "").replace(/\D/g, "");
const nk = s => String(s ?? "").replace(/\s/g, "").toLowerCase();
const fmtPhone = v => {
  const d = digits(v);
  if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return v;
};
const emailOf = id => `${id.trim().toLowerCase()}@${EMAIL_DOMAIN}`;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 3200);
}
const authMsg = e => ({
  "auth/invalid-credential": "아이디 또는 비밀번호가 올바르지 않습니다.",
  "auth/wrong-password": "비밀번호가 올바르지 않습니다.",
  "auth/user-not-found": "존재하지 않는 아이디입니다.",
  "auth/too-many-requests": "시도가 너무 많습니다. 잠시 후 다시 시도하세요.",
  "auth/email-already-in-use": "이미 사용 중인 아이디입니다.",
  "auth/weak-password": "비밀번호는 6자 이상이어야 합니다.",
  "auth/network-request-failed": "네트워크 오류입니다."
}[e.code] || `오류: ${e.code || e.message}`);
function closeModal() { $("#modalRoot").innerHTML = ""; }

/* ---------- 상태 ---------- */
let me = null;                 // {uid, name, role, loginId}  role: super | admin | sales
let tab = "list";
let ym = "";                   // "" = 전체 기간, "yyyy-mm" = 해당 월
const thisYm = todayStr().slice(0, 7);
let ymWas = null;               // 콜량·통계 탭이 월을 강제로 바꾸기 전의 목록 조회 월
let filterUid = "";            // 관리자 사원 필터
let loadedKey = "";           // 마지막으로 불러온 (월|사원) — 탭 이동 시 갱신 여부 판단
let callUid = "";              // 일별 콜량 탭에서 관리자가 고른 사원
let search = "";
let onlyIssue = false;            // 목록에서 오류 표시 건만 보기
let contracts = [], dailies = [], users = [], pendings = [], transfers = [];
const selected = new Set();    // 관리자 목록에서 체크한 회원 id
const PEND = "pending:";       // 아직 계정이 없는 담당자의 ownerUid 접두어
const pendId = n => n.replace(/[\/\s]+/g, "_");
// 실시간·구디비 구분 없이 같은 DB 출처 목록을 쓴다. (예전 설정 문서의 두 목록은 합쳐서 읽는다)
const SRC_CANON = { "급등포착훈련소": "급등", "급등포착": "급등", "개인db": "개인DB", "차프로(블)": "기타" };   // 같은 DB로 취급할 이름
const canonSrc = n => SRC_CANON[String(n ?? "").trim()] ?? String(n ?? "").trim();
const unifySrc = (a, b) => { const u = [...new Set([...(a || []), ...(b || [])].map(canonSrc).filter(Boolean))]; return { realtime: [...u], old: [...u] }; };
let settings = unifySrc(DEFAULT_DB.realtime, DEFAULT_DB.old);

const isMgr = () => me?.role === "sales" && me.tier === "M";                 // M 등급 영업사원
const tierOfUid = uid => {
  if (uid === me?.uid) return me.tier === "M" ? "M" : "N";
  if (String(uid || "").startsWith(PEND)) return "N";
  const u = users.find(x => x.uid === uid);
  return u && u.role === "sales" && u.tier === "M" ? "M" : "N";
};
const ALL_N = "__N";                 // M 등급이 보는 'N 등급 사원 전체'
const isResigned = u => u?.resigned === true;
const RESIGNED = "__resigned";      // 사원 필터: 퇴사 사원 전체
let userFilter = "재직";           // 사원 관리 탭 필터
const isSuper = () => me?.role === "super";
const isAdmin = () => me?.role === "admin" || me?.role === "super";
const roleLabel = r => ({ super: "슈퍼 관리자", admin: "일반 관리자", sales: "영업사원" }[r] || r);
const nameOf = uid => String(uid || "").startsWith(PEND) ? `${uid.slice(PEND.length)} (미가입)`
  : users.find(u => u.uid === uid)?.name || (uid === me?.uid ? me.name : "(알수없음)");
const ownerOptions = sel => users.map(u => `<option value="${u.uid}" ${u.uid === sel ? "selected" : ""}>${esc(u.name)}${isResigned(u) ? " (퇴사)" : ""}</option>`).join("")
  + pendings.map(p => `<option value="${PEND}${esc(p.name)}" ${PEND + p.name === sel ? "selected" : ""}>${esc(p.name)} (미가입)</option>`).join("");

/* 금액·분류 */
const amt = c => Number(c.amount) || 0;
const isNeg = c => amt(c) < 0;                         // 예전 방식: 음수 금액 행 = 환불 행
const isRefund = c => amt(c) < 0 || c.refund === true;   // 환불 표시(음수 행 또는 환불 정보가 기입된 계약)
const refAmt = c => c.refund === true ? -Math.abs(Number(c.refundAmount) || 0) : (amt(c) < 0 ? amt(c) : 0);
const posAmt = c => amt(c) > 0 ? amt(c) : 0;
const isUpsell = c => c.contractType === "업셀";

/* ---------- 검수시트 부가 항목 (시트의 나머지 내용을 그대로 보관) ---------- */
// [저장 필드, 화면·CSV 이름, 종류(text|money), 엑셀 머리글(공백 제거·소문자)]
const EXTRA = [
  ["srcSheet", "출처 시트", "text", []],
  ["branch", "지점", "text", ["지점"]],
  ["payMethod", "결제방법", "text", ["결제방법"]],
  ["typeRaw", "원본 분류", "text", []],
  ["afterProfit", "수익본 이후 입금", "text", ["수익본이후입금"]],
  ["expected", "입금 예정 계약", "text", ["입금예정계약"]],
  ["support", "매출지원", "text", ["매출지원"]],
  ["totalAmount", "총 계약금액", "money", ["총계약금액"]],
  ["balance", "잔금", "money", ["잔금"]],
  ["balancePaid", "잔금 입금 여부", "text", ["잔금입금여부"]],
  ["sentDate", "계약서 발송일", "text", ["계약서발송일"]],
  ["signDate", "서명 일자", "text", ["서명일자"]],
  ["happyCall", "해피콜", "text", ["해피콜"]],
  ["salesCall", "영업콜", "text", ["영업콜"]],
  ["proxySign", "대리서명 여부", "text", ["대리서명여부"]],
  ["prepay", "선지급", "money", ["선지급"]],
  ["permName", "퍼미션 이름", "text", ["퍼미션이름"]],
  ["srcDetail", "기타 DB 이름", "text", ["기타db이름"]]
];
// 금액 칸: 숫자로 읽히면 숫자, '-' 같은 문구면 그대로 둔다.
const moneyVal = v => { const t = String(v ?? "").replace(/,/g, "").trim(); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t; };
const extraShow = (t, v) => t === "money" && typeof v === "number" ? won(v) : String(v ?? "");
const extraOf = r => ({ ...Object.fromEntries(EXTRA.map(([k]) => [k, r[k] ?? ""])), kind: r.kind || "" });   // kind: 용돈 | 잔금 | ""
const kindClass = k => k === "용돈" ? "k-yd" : k === "잔금" ? "k-jg" : k === "계약 미보고" ? "k-mb" : "";
const joinNote = (a, b) => a ? `${a} / ${b}` : b;
// 상태가 실시간이고 DB 출처가 퍼미션이면 비고에 'DB출처 : 퍼미션(이름)'을 넣는다. (비고에 이미 DB출처 문구가 있으면 그대로 둔다)
// DB 출처가 퍼미션 / 기타이면 비고에 출처를 풀어서 적는다.
//   실시간 + 퍼미션 → 'DB출처 : 퍼미션(이름)'      기타 + 이름 → 'DB출처 : 차트픽 구디비' (이름 + 상태)
const autoDbLine = d => d.src === "퍼미션" && d.status === "실시간" && d.perm ? `DB출처 : 퍼미션(${d.perm})`
  : d.src === "기타" && d.detail ? `DB출처 : ${d.detail}${d.status ? " " + d.status : ""}` : "";
// nw: 지금 값, prev: 수정 전 값(있으면 앞서 자동으로 넣은 문구를 지우고 새로 만든다). 비고에 이미 'DB출처 :' 문구가 있으면 그대로 둔다.
function applyDbNote(note, nw, prev) {
  let n = String(note || "").trim();
  const old = prev ? autoDbLine(prev) : "";
  if (old) n = n.split(old).join("").replace(/\s*\/\s*(?:\/\s*)+/g, " / ").replace(/^\s*\/\s*|\s*\/\s*$/g, "").trim();
  const line = autoDbLine(nw);
  return line && !/DB\s*출처\s*:/.test(n) ? joinNote(n, line) : n;
}
const extraRows = (c, row) => (c.kind ? row("구분", c.kind) : "") + EXTRA.map(([k, l, t]) => c[k] === undefined || c[k] === "" ? "" : row(l, extraShow(t, c[k]))).join("");

/* ---------- 계약 기간 (시작일·종료일·무료 바우처) ---------- */
const isDate = s => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
// yyyy-mm-dd 에 일/주/개월/년을 더한다. (개월·년은 말일을 넘으면 그 달 말일로 맞춤)
function addSpan(s, qty, unit) {
  const [y, m, d] = s.split("-").map(Number);
  let dt;
  if (unit === "일" || unit === "주") dt = new Date(Date.UTC(y, m - 1, d + qty * (unit === "주" ? 7 : 1)));
  else {
    const t = m - 1 + (unit === "년" ? qty * 12 : qty), yy = y + Math.floor(t / 12), mm = ((t % 12) + 12) % 12;
    const dim = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    dt = new Date(Date.UTC(yy, mm, Math.min(d, dim)));
  }
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
// 시작일·종료일·바우처로 최종 종료일과 표기 문구를 만든다. 문제가 있으면 error.
function buildPeriod(start, end, qty, unit) {
  if (!start && !end) return qty ? { error: "무료 바우처를 반영하려면 계약 시작일과 종료일을 입력하세요." } : { period: "", endFinal: "" };
  if (!isDate(start) || !isDate(end)) return { error: "계약 시작일과 종료일을 yyyy-mm-dd 형식(예: 2026-10-01)으로 모두 입력하세요." };
  if (end < start) return { error: "계약 종료일이 시작일보다 빠를 수 없습니다." };
  const endFinal = qty > 0 ? addSpan(end, qty, unit) : end;
  return { endFinal, period: `${start} ~ ${endFinal}${qty > 0 ? " (무료 바우처 기간 포함)" : ""}` };
}
// 엑셀의 "26. 10. 1 ~ 26. 11. 1" 같은 문구를 yyyy-mm-dd 로 읽는다.
function parsePeriodText(t) {
  const m = /(\d{2,4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*\.?\s*~\s*(\d{2,4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/.exec(String(t || ""));
  if (!m) return null;
  const Y = v => String(v.length === 2 ? 2000 + +v : v);
  const a = `${Y(m[1])}-${pad(+m[2])}-${pad(+m[3])}`, b = `${Y(m[4])}-${pad(+m[5])}-${pad(+m[6])}`;
  return isDate(a) && isDate(b) ? { startDate: a, endDate: b, endFinal: b, period: `${a} ~ ${b}` } : null;
}

/* ---------- DB 출처 (실시간 / 구디비) ---------- */
const allSources = () => [...settings.realtime];
function dbOptions(sel) {
  sel = canonSrc(sel);
  const list = allSources(); if (sel && !list.includes(sel)) list.push(sel);
  return `<option value=""></option>` + list.map(s => `<option value="${esc(s)}" ${s === sel ? "selected" : ""}>${esc(s)}${settings.realtime.includes(s) ? "" : " (미등록)"}</option>`).join("");
}
async function loadSettings() {
  try {
    const s = await getDoc(doc(db, "settings", "db"));
    if (s.exists()) { const d = s.data(); settings = unifySrc(d.realtime, d.old); }
  } catch (e) { console.warn("설정을 불러오지 못해 기본값을 사용합니다.", e); }
}

/* ---------- 로그인 ---------- */
$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault(); $("#lerr").textContent = "";
  try {
    await signInWithEmailAndPassword(auth, emailOf($("#lid").value), $("#lpw").value);
  } catch (err) { $("#lerr").textContent = authMsg(err); }
});
$("#btnOut").onclick = () => signOut(auth);

onAuthStateChanged(auth, async user => {
  if (!user) { me = null; $("#app").classList.add("hidden"); $("#login").classList.remove("hidden"); return; }
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists() || snap.data().active !== true) {
      await signOut(auth);
      $("#lerr").textContent = "사용이 중지되었거나 등록되지 않은 계정입니다. 관리자에게 문의하세요.";
      return;
    }
    const d = snap.data();
    me = { uid: user.uid, name: d.name, role: d.role, loginId: d.loginId, tier: d.tier === "M" ? "M" : "N" };   // 등급(M/N)은 화면에 표시하지 않음
    $("#who").textContent = `${me.name} (${roleLabel(me.role)})`;
    $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
    tab = "list"; filterUid = ""; callUid = ""; search = ""; selected.clear();
    await loadSettings();
    if (isAdmin()) await loadUsers(); else if (isMgr()) await loadPeers();
    buildTabs(); await loadMonth(); render();
  } catch (err) {
    console.error(err);
    await signOut(auth);
    $("#lerr").textContent = "계정 정보를 불러오지 못했습니다. (보안 규칙/설정을 확인하세요)";
  }
});

/* ---------- 데이터 로드 ---------- */
// M 등급 영업사원: N 등급 사원 목록만 읽는다(이름 표시·선택용).
async function loadPeers() {
  try {
    const s = await getDocs(query(collection(db, "users"), where("role", "==", "sales")));
    users = s.docs.map(d => ({ uid: d.id, ...d.data() })).filter(u => u.uid !== me.uid && u.tier !== "M").sort((a, b) => (a.name || "").localeCompare(b.name || "", "ko"));
  } catch (e) { console.warn("사원 목록을 불러오지 못했습니다.", e); users = []; }
}
async function loadUsers() {
  const s = await getDocs(collection(db, "users"));
  users = s.docs.map(d => ({ uid: d.id, ...d.data() })).sort((a, b) => (a.name || "").localeCompare(b.name || "", "ko"));
  const p = await getDocs(collection(db, "pending"));
  pendings = p.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || "").localeCompare(b.name || "", "ko"));
  // '담당자 이관 중'인 회원(대상 계정이 아직 없음)을 대상 이름·아이디별로 묶는다.
  const t = await getDocs(query(collection(db, "contracts"), where("transferLoginId", ">", "")));
  const g = new Map();
  t.docs.forEach(d => {
    const v = d.data(), k = `${v.transferLoginId}|${nk(v.transferName)}`;
    const o = g.get(k) || { loginId: v.transferLoginId, name: v.transferName, count: 0, froms: new Set() };
    o.count++; o.froms.add(v.ownerUid); g.set(k, o);
  });
  transfers = [...g.values()];
}
// 계약은 한 번에 전부 읽고(범위: 본인 또는 선택한 사원), 월 필터는 화면 안에서 적용한다.
async function loadMonth() {
  if (isAdmin() && filterUid === RESIGNED) {          // 퇴사 사원들의 회원을 한 번에
    const ids = users.filter(isResigned).map(u => u.uid), chunks = [];
    for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
    const snaps = await Promise.all(chunks.map(ch => getDocs(query(collection(db, "contracts"), where("ownerUid", "in", ch)))));
    contracts = snaps.flatMap(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  } else {
    let own;
    if (isAdmin()) own = filterUid ? [where("ownerUid", "==", filterUid)] : [];
    else if (isMgr() && filterUid === ALL_N) own = [where("ownerTier", "==", "N")];
    else if (isMgr() && filterUid) own = [where("ownerUid", "==", filterUid), where("ownerTier", "==", "N")];
    else own = [where("ownerUid", "==", me.uid)];
    const a = await getDocs(query(collection(db, "contracts"), ...own));
    contracts = a.docs.map(d => ({ id: d.id, ...d.data() }));
  }
  loadedKey = filterUid;
}

/* ---------- 탭 ---------- */
function buildTabs() {
  const items = [["list", "회원 목록·입력"], ["calls", "일별 콜량 입력"]];
  if (isSuper()) items.push(["stats", "영업 데이터 통계"]);
  if (isAdmin()) items.push(["issues", "오류 확인"]);
  if (isAdmin()) items.push(["users", "사원 관리"]);
  if (isSuper()) items.push(["settings", "DB 출처 설정"]);
  $("#tabs").innerHTML = items.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? "on" : ""}">${l}</button>`).join("");
  $("#tabs").onclick = async e => {
    const t = e.target.dataset.t; if (!t) return;
    tab = t; buildTabs();
    if (t === "users") await loadUsers();
    if ((t === "calls" || t === "stats") && !ym) { ymWas = ""; ym = thisYm; }
    if (t === "list" && ymWas !== null) { if (ym === thisYm) ym = ymWas; ymWas = null; }     // 콜량 입력은 월 단위
    if ((t === "list" || t === "calls") && loadedKey !== filterUid) await loadMonth();
    if (t === "settings") { await loadSettings(); draft = null; }
    render();
  };
}
function render() {
  if (tab === "list") renderList();
  else if (tab === "calls") renderCalls();
  else if (tab === "stats") renderStats();
  else if (tab === "issues") renderIssues();
  else if (tab === "users") renderUsers();
  else if (tab === "settings") renderSettings();
}

/* ---------- 공통 바 (월/사원 선택) ---------- */
function monthBar(extra = "") {
  const sel = isAdmin()
    ? `<div><label>사원</label><select id="fUid"><option value="">전체</option><option value="${RESIGNED}" ${filterUid === RESIGNED ? "selected" : ""}>▶ 퇴사 사원 전체</option>${ownerOptions(filterUid)}</select></div>`
    : isMgr() ? `<div><label>회원 보기</label><select id="fUid"><option value="">내 회원</option><option value="${ALL_N}" ${filterUid === ALL_N ? "selected" : ""}>▶ 다른 사원 회원 전체</option>${ownerOptions(filterUid)}</select></div>` : "";
  const months = [...new Set([...contracts.map(c => c.ym).filter(Boolean), ...(ym ? [ym] : [])])].sort().reverse();
  return `<div class="bar"><div><label>조회 월</label><select id="fYm"><option value="">전체 (${contracts.length}건)</option>${months.map(m => `<option value="${m}" ${m === ym ? "selected" : ""}>${m} (${contracts.filter(c => c.ym === m).length}건)</option>`).join("")}</select></div>${sel}${extra}</div>`;
}
function bindMonthBar() {
  $("#fYm").onchange = e => { ym = e.target.value || ""; renderList(); };      // 다시 읽지 않고 화면에서만 거름
  const s = $("#fUid"); if (s) s.onchange = async e => { filterUid = e.target.value; await loadMonth(); render(); };
}

/* ---------- 회원 목록 ---------- */
function renderList() {
  const kw = search.trim().toLowerCase();
  const issueCount = contracts.filter(c => issueOpenNow(c) && (!ym || c.ym === ym)).length;
  const rows = contracts
    .filter(c => !ym || c.ym === ym)
    .filter(c => !(onlyIssue && isAdmin()) || issueOpenNow(c))
    .filter(c => !kw || `${c.name} ${c.phone} ${c.dbSource} ${c.note} ${c.upsellNote}`.toLowerCase().includes(kw))
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || ((b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
  const ok = rows.filter(c => !isNeg(c));
  const sNew = ok.filter(c => !isUpsell(c)).reduce((s, c) => s + posAmt(c), 0);
  const sUp = ok.filter(isUpsell).reduce((s, c) => s + posAmt(c), 0);
  const refunds = rows.filter(isRefund), sRef = rows.reduce((s, c) => s + refAmt(c), 0);
  const adm = isAdmin();
  const showOwner = adm || (isMgr() && !!filterUid);        // M 등급이 다른 사원의 회원을 볼 때도 담당자 열 표시
  const others = c => !adm && c.ownerUid !== me.uid;         // 남의 회원은 보기만 가능

  $("#view").innerHTML = `
    <div class="card">
      ${monthBar(`<div class="grow"><label>검색 (이름·전화·DB·비고)</label><input id="fSearch" value="${esc(search)}" placeholder="검색어"></div>
        <button class="btn" id="btnNew">+ 회원 추가</button>
        ${adm ? '<button class="btn ghost" id="btnTr">선택 회원 이관</button><button class="btn danger" id="btnDel">선택 삭제</button>' : ""}
        <button class="btn ghost" id="btnImp">엑셀 가져오기</button>
        ${adm ? '<button class="btn ghost" id="btnBulk">통합 시트 가져오기</button>' : ""}
        ${adm ? `<label class="inl" style="margin-bottom:9px"><input type="checkbox" id="fIssue" ${onlyIssue ? "checked" : ""}> ⚠ 오류만 (${issueCount})</label>` : ""}
        <button class="btn ghost" id="btnCsv">엑셀(CSV) 저장</button>`)}
      <div class="sum">
        <div><span class="muted">건수 (환불 행 제외)</span><b>${ok.length}건</b></div>
        <div><span class="muted">신규 금액</span><b>${won(sNew)}원</b></div>
        <div><span class="muted">업셀 금액</span><b>${won(sUp)}원</b></div>
        <div><span class="muted">환불 ${refunds.length}건</span><b style="color:var(--red)">${won(sRef)}원</b></div>
        <div><span class="muted">합계 (환불 반영)</span><b>${won(sNew + sUp + sRef)}원</b></div>
      </div>
      <div class="tblwrap"><table>
        <thead><tr>${adm ? '<th><input type="checkbox" id="selAll" style="width:auto"></th><th title="확인이 필요한 건">⚠</th>' : ""}<th>입금 날짜</th>${showOwner ? "<th>담당자</th>" : ""}${adm ? "<th>담당자 이관 중</th>" : ""}<th>회원명</th><th>전화번호</th><th>DB 출처</th><th>상태</th><th>계약 분류</th><th>등급 분류</th><th class="n">계약 금액</th><th>환불</th><th>계약 기간</th><th>업셀 여부 / 비고</th></tr></thead>
        <tbody>${rows.map((c, i) => `<tr class="click ${kindClass(c.kind)} ${isRefund(c) ? "refund" : ""}" data-id="${c.id}">
          ${adm ? `<td class="sel"><input type="checkbox" data-sel="${c.id}" data-idx="${i}" style="width:auto" ${selected.has(c.id) ? "checked" : ""}></td><td class="c">${issueOpenNow(c) ? `<span class="warnico" title="${esc(issueParts(c.issue, c.kind).join(" | "))}">⚠</span>` : ""}</td>` : ""}
          <td>${esc(c.date)}</td>${showOwner ? `<td>${esc(nameOf(c.ownerUid))}</td>` : ""}${adm ? `<td>${c.transferLoginId ? `<span class="tag warn">→ ${esc(c.transferName)} (${esc(c.transferLoginId)})</span>` : ""}</td>` : ""}
          <td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${esc(canonSrc(c.dbSource))}</td><td>${esc(c.status)}</td><td>${esc(c.contractType)}${c.kind ? ` <span class="tag ${c.kind === "용돈" ? "yd" : c.kind === "잔금" ? "jg" : "mb"}">${esc(c.kind)}</span>` : ""}</td><td>${esc(c.grade)}</td>
          <td class="n">${won(amt(c))}</td><td>${isRefund(c) ? `<span class="tag off">환불</span>${c.refund ? ` <span class="muted">${won(refAmt(c))}${c.refundDate ? " · " + esc(c.refundDate) : ""}</span>` : ""}` : ""}</td><td>${esc(c.period)}</td>
          ${(() => { const t = [c.upsellNote, c.note].filter(Boolean).join(" / "); return `<td title="${esc(t)}">${esc(t.slice(0, 40))}${t.length > 40 ? "…" : ""}</td>`; })()}</tr>`).join("") || `<tr><td colspan="16" class="muted" style="padding:24px;text-align:center">데이터가 없습니다.</td></tr>`}</tbody>
      </table></div>
      <p class="muted">행을 누르면 수정·삭제할 수 있습니다. 환불(계약 금액이 음수) 행은 빨간 배경으로 표시되며, 누르면 본 계약을 확인할 수 있습니다.${adm ? " 체크박스는 Shift를 누른 채 클릭하면 연속으로 선택됩니다." : ""}</p>
    </div>`;
  bindMonthBar();
  $("#fSearch").oninput = e => { search = e.target.value; const pos = e.target.selectionStart; renderList(); const i = $("#fSearch"); i.focus(); i.setSelectionRange(pos, pos); };
  $("#btnNew").onclick = () => openForm(null);
  $("#btnCsv").onclick = () => exportCsv(rows);
  $("#btnImp").onclick = openImport;
  if (adm) { $("#btnBulk").onclick = openBulkImport; $("#fIssue").onchange = e => { onlyIssue = e.target.checked; renderList(); }; }
  if (adm) {
    const visible = new Set(rows.map(c => c.id));
    [...selected].forEach(id => { if (!visible.has(id)) selected.delete(id); });
    const cbs = [...$("#view").querySelectorAll("input[data-sel]")];
    const upd = () => {
      $("#btnTr").textContent = selected.size ? `선택 회원 이관 (${selected.size})` : "선택 회원 이관";
      $("#btnDel").textContent = selected.size ? `선택 삭제 (${selected.size})` : "선택 삭제";
      $("#selAll").checked = rows.length > 0 && selected.size === rows.length;
    };
    upd();
    $("#selAll").onchange = e => { rows.forEach(c => e.target.checked ? selected.add(c.id) : selected.delete(c.id)); cbs.forEach(cb => cb.checked = e.target.checked); upd(); };
    let last = -1;   // 마지막으로 클릭한 체크박스 위치 (Shift 연속 선택용)
    cbs.forEach(cb => cb.onclick = e => {
      const i = +cb.dataset.idx, on = cb.checked;
      if (e.shiftKey && last >= 0) {
        for (let k = Math.min(i, last); k <= Math.max(i, last); k++) { cbs[k].checked = on; on ? selected.add(rows[k].id) : selected.delete(rows[k].id); }
      } else on ? selected.add(cb.dataset.sel) : selected.delete(cb.dataset.sel);
      last = i; upd();
    });
    $("#btnTr").onclick = transferSelected;
    $("#btnDel").onclick = deleteSelected;
  }
  $("#view").querySelector("tbody").onclick = e => {
    if (e.target.closest("td.sel") || e.target.closest("input")) return;
    const tr = e.target.closest("tr[data-id]"); if (!tr) return;
    const c = contracts.find(x => x.id === tr.dataset.id);
    if (others(c)) openReadOnly(c); else if (isNeg(c)) askRefund(c); else openForm(c);
  };
}

async function deleteSelected() {
  if (!selected.size) return toast("삭제할 회원을 먼저 체크하세요.");
  if (!confirm(`체크한 회원 ${selected.size}건을 삭제할까요?\n삭제하면 되돌릴 수 없습니다.`)) return;
  try {
    await commitOps([...selected].map(id => b => b.delete(doc(db, "contracts", id))));
    const n = selected.size; selected.clear();
    await loadMonth(); render(); toast(`${n}건을 삭제했습니다.`);
  } catch (er) { console.error(er); toast("삭제 실패: " + (er.code || er.message)); }
}

/* ---------- 환불 행 → 본 계약 확인 ---------- */
function askRefund(c) {
  $("#modalRoot").innerHTML = `<div class="modal"><div class="box" style="max-width:420px">
    <h2>환불 건</h2>
    <p style="margin:0 0 6px"><b>${esc(c.name)}</b> (${esc(c.phone)}) · ${won(amt(c))}원</p>
    <p>해당 회원의 본 계약 건을 확인하시겠습니까?</p>
    <div class="actions"><button class="btn ghost" id="rno">아니오 (이 환불 건 수정)</button><button class="btn" id="ryes">예</button></div></div></div>`;
  $("#rno").onclick = () => { closeModal(); openForm(c); };
  $("#ryes").onclick = async () => {
    closeModal();
    const key = digits(c.phone);
    if (!key) return alert("이 환불 건에 전화번호가 없어 본 계약을 찾을 수 없습니다.");
    try {
      const own = isAdmin() ? [] : [where("ownerUid", "==", me.uid)];
      const s = await getDocs(query(collection(db, "contracts"), ...own, where("phoneKey", "==", key)));
      const list = s.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter(x => x.id !== c.id && nk(x.name) === nk(c.name) && amt(x) >= 0)
        .sort((a, b) => (a.date || "").localeCompare(b.date || "") || ((a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0)));
      if (!list.length) return alert("회원명과 전화번호가 모두 일치하는 본 계약 건이 없습니다.");
      showOriginals(list, c);
    } catch (er) { console.error(er); alert("본 계약을 불러오지 못했습니다: " + (er.code || er.message)); }
  };
}
function showOriginals(list, refund) {
  let i = list.length - 1;     // 가장 최근 계약부터
  const draw = () => {
    const x = list[i];
    const row = (k, v) => `<dt>${k}</dt><dd>${v === "" || v == null ? '<span class="muted">-</span>' : esc(v)}</dd>`;
    $("#modalRoot").innerHTML = `<div class="modal"><div class="box" style="max-width:760px">
      <div class="vhead"><b>${esc(refund.name)} (${esc(refund.phone)}) 님의 본 계약</b><span class="muted">${i + 1} / ${list.length}${i === list.length - 1 ? " · 가장 최근" : ""}</span></div>
      <div class="vrow">
        <button class="vnav" id="vprev" title="이전 계약" ${i === 0 ? "disabled" : ""}>&lt;</button>
        <dl class="vcard">
          ${row("입금 날짜", x.date)}${isAdmin() ? row("담당자", nameOf(x.ownerUid)) : ""}${row("회원명", x.name)}${row("전화번호", x.phone)}
          ${row("DB 출처", canonSrc(x.dbSource))}${row("상태", x.status)}${row("계약 분류", x.contractType)}${row("등급 분류", x.grade)}
          ${row("계약 금액", won(amt(x)) + "원")}${row("계약 기간", x.period)}${row("무료 바우처", x.voucher)}${row("업셀 여부", x.upsellNote)}${row("비고", x.note)}${extraRows(x, row)}
        </dl>
        <button class="vnav" id="vnext" title="다음 계약" ${i === list.length - 1 ? "disabled" : ""}>&gt;</button>
      </div>
      <div class="actions"><button class="btn ghost" id="vedit">이 계약 수정</button><button class="btn" id="vclose">닫기</button></div></div></div>`;
    $("#vprev").onclick = () => { if (i > 0) { i--; draw(); } };
    $("#vnext").onclick = () => { if (i < list.length - 1) { i++; draw(); } };
    $("#vclose").onclick = closeModal;
    $("#vedit").onclick = () => { closeModal(); openForm(x); };
  };
  draw();
}

/* ---------- 회원 입력/수정 모달 ---------- */
function openReadOnly(c) {
  const row = (k, v) => `<dt>${k}</dt><dd>${v === "" || v == null ? '<span class="muted">-</span>' : esc(v)}</dd>`;
  $("#modalRoot").innerHTML = `<div class="modal"><div class="box" style="max-width:640px">
    <div class="vhead"><b>${esc(c.name)} (${esc(c.phone)})</b><span class="muted">보기 전용 · 담당자 ${esc(nameOf(c.ownerUid))}</span></div>
    <dl class="vcard" style="margin-bottom:12px">
      ${row("입금 날짜", c.date)}${row("계약 분류", c.contractType)}${row("DB 출처", canonSrc(c.dbSource))}${row("상태", c.status)}${row("등급 분류", c.grade)}
      ${row("계약 금액", won(amt(c)) + "원")}${row("계약 기간", c.period)}${row("무료 바우처", c.voucher)}${row("비고", c.note)}${extraRows(c, row)}
      ${c.refund ? row("환불", `${won(refAmt(c))}원 · ${c.refundDate || ""} · ${c.refundGrade || ""} ${c.refundReason || ""}`) : ""}
    </dl><div class="actions"><button class="btn" id="roclose">닫기</button></div></div></div>`;
  $("#roclose").onclick = closeModal;
}
function openForm(c) {
  const e = c || { date: todayStr(), status: "", contractType: OPTIONS.contractType[0], grades: [] };
  const opt = (arr, v) => `<option value=""></option>` + (v && !arr.includes(v) ? [...arr, v] : arr).map(x => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("");
  const isUp0 = e.contractType === "업셀";
  const gradeBoxes = (name, list, sel) => `<div class="chk">${[...new Set([...list, ...sel.filter(g => name === "grades_up" || g !== "밸류업")])].map(g => `<label><input type="checkbox" name="${name}" value="${esc(g)}" ${sel.includes(g) ? "checked" : ""}>${esc(g)}</label>`).join("")}</div>`;
  const selG = e.grades || [];
  const needKind = c && !e.kind && (/용돈/.test(e.note || "") || !selG.length);
  const voucherRow = p => `<div><label>무료 바우처 (수치 + 단위)</label>
        <div style="display:flex;gap:8px"><input name="${p}vqty" type="number" min="1" step="1" inputmode="numeric" placeholder="수치" value="${e.voucherQty || ""}" style="flex:1">
        <select name="${p}vunit" style="flex:1">${["일", "주", "개월", "년"].map(u => `<option ${u === (e.voucherUnit || "일") ? "selected" : ""}>${u}</option>`).join("")}</select></div></div>`;
  $("#modalRoot").innerHTML = `<div class="modal"><form class="box" id="cf">
    <h2>${c ? "회원 정보 수정" : "회원 추가"}</h2>
    <div class="fscroll">
    ${c && issueOpenNow(c) && isAdmin() ? `<div class="issuebox"><b>⚠ 확인 필요</b><div class="issuelist">${issueParts(c.issue, c.kind).map(x => `<div${x.startsWith("[구분]") ? ' class="issueline-kind"' : ""}>${esc(x)}</div>`).join("")}</div>
      <label class="inl"><input type="checkbox" name="issueDone"> 확인했습니다 (오류 표시 해제)</label></div>` : ""}
    <div class="grid">
      ${isAdmin() ? `<div class="full"><label>담당자</label><select name="owner">${ownerOptions(c ? c.ownerUid : (filterUid || me.uid))}</select></div>` : ""}
      <div class="full"><label>계약 분류 * (선택한 분류의 입력란만 나타납니다)</label><select name="contractType">${opt(OPTIONS.contractType, e.contractType)}</select></div>
      <div class="full"><label>구분 (계약이 아닌 입금이면 체크)</label>
        <div class="chk"><label><input type="checkbox" name="kindYd" ${e.kind === "용돈" ? "checked" : ""}>용돈</label><label><input type="checkbox" name="kindJg" ${e.kind === "잔금" ? "checked" : ""}>잔금</label><label><input type="checkbox" name="kindMb" ${e.kind === "계약 미보고" ? "checked" : ""}>계약 미보고</label></div>
        <div id="kindWarn" class="muted" ${needKind ? 'data-need="1" style="color:var(--warn)"' : ""}>${needKind ? "⚠ 비고에 '용돈'이 적혀 있거나 등급이 비어 있습니다. 용돈 / 잔금 / 계약 미보고를 체크 박스로 구분해 주세요." : "용돈은 연한 파랑, 잔금은 연한 회색, 계약 미보고는 연한 보라 배경으로 목록에 표시됩니다."}</div></div>
    </div>
    <div class="sech" style="margin-top:14px">[회원 정보]</div>
    <div class="grid">
      <div><label>회원명 *</label><input name="name" value="${esc(e.name)}" required></div>
      <div><label>전화번호 <span id="phReq">*</span></label><input name="phone" inputmode="tel" value="${esc(e.phone)}" required></div>
      <div><label>DB 출처</label><select name="dbSource">${dbOptions(e.dbSource)}</select></div>
      <div><label>상태</label><select name="status">${opt(OPTIONS.status, e.status)}</select></div>
      <div id="permBox"><label>퍼미션 이름 (DB 출처가 퍼미션일 때)</label><select name="x_permName">${opt(OPTIONS.permNames || [], e.permName)}</select></div>
      <div id="srcBox"><label>기타 DB 이름 (DB 출처가 기타일 때, 예: 차트픽)</label><input name="x_srcDetail" value="${esc(e.srcDetail)}" autocomplete="off"></div>
    </div>
    <div class="sec" id="secNew">
    <hr class="sep">
    <div class="sech">[신규 회원 정보]</div>
    <div class="grid">
      <div><label>입금 날짜 *</label><input type="date" name="date" value="${esc(e.date)}"></div>
      <div></div>
      <div class="full"><label>등급 분류 (밸류업은 여기서 제외)</label>${gradeBoxes("grades_new", OPTIONS.grades.filter(g => g !== "밸류업"), isUp0 ? [] : selG)}</div>
      <div><label>계약 금액 (원)</label><input name="n_amount" inputmode="numeric" value="${!isUp0 && e.amount ? won(e.amount) : ""}"></div>
      <div></div>
      <div><label>계약 시작일 (yyyy-mm-dd)</label><input name="n_startDate" inputmode="numeric" maxlength="10" placeholder="2026-10-01" autocomplete="off" value="${isUp0 ? "" : esc(e.startDate)}"></div>
      <div><label>계약 종료일 (yyyy-mm-dd)</label><input name="n_endDate" inputmode="numeric" maxlength="10" placeholder="2026-11-01" autocomplete="off" value="${isUp0 ? "" : esc(e.endDate)}"></div>
      ${voucherRow("n_")}
      <div id="n_phint" class="muted" style="align-self:end;padding-bottom:9px"></div>
      <div class="full"><label>비고</label><textarea name="n_note">${isUp0 ? "" : esc(e.note)}</textarea></div>
    </div></div>
    <div class="sec" id="secUp">
    <hr class="sep">
    <div class="sech">[업셀 정보]</div>
    <div class="grid">
      <div><label>입금 날짜 *</label><input type="date" name="u_date" value="${isUp0 ? esc(e.date) : ""}"></div>
      <div></div>
      <div class="full"><label>등급 분류 (밸류업 포함) = 업셀 등급</label>${gradeBoxes("grades_up", OPTIONS.grades, isUp0 ? selG : [])}</div>
      <div><label>업셀 계약 금액 (원)</label><input name="u_amount" inputmode="numeric" value="${isUp0 && e.amount ? won(e.amount) : ""}"></div>
      <div></div>
      <div><label>계약 시작일 (yyyy-mm-dd)</label><input name="u_startDate" inputmode="numeric" maxlength="10" placeholder="2026-10-01" autocomplete="off" value="${isUp0 ? esc(e.startDate) : ""}"></div>
      <div><label>계약 종료일 (yyyy-mm-dd)</label><input name="u_endDate" inputmode="numeric" maxlength="10" placeholder="2026-11-01" autocomplete="off" value="${isUp0 ? esc(e.endDate) : ""}"></div>
      ${voucherRow("u_")}
      <div id="u_phint" class="muted" style="align-self:end;padding-bottom:9px"></div>
      <div class="full"><label>비고</label><textarea name="u_note">${isUp0 ? esc(e.note) : ""}</textarea></div>
    </div></div>
    ${c && c.period && !c.startDate ? `<div class="muted" style="margin-top:8px">기존에 입력된 계약 기간: ${esc(c.period)} (시작일·종료일을 입력하면 바뀝니다)</div>` : ""}
    ${c && c.voucher && !c.voucherQty ? `<div class="muted">기존에 입력된 무료 바우처: ${esc(c.voucher)}</div>` : ""}
    <hr class="sep">
    <div class="sech">[검수 정보]</div>
    <div class="grid">${EXTRA.filter(x => !["permName", "srcDetail"].includes(x[0])).map(([k, l, t]) => `<div><label>${l}</label><input name="x_${k}" value="${esc(extraShow(t, e[k]))}" autocomplete="off"></div>`).join("")}</div>
    <hr class="redline">
    <div class="sech" style="color:var(--red)">[환불 정보]</div>
    <div class="grid">
      <div class="full"><label class="inl"><input type="checkbox" name="refund" ${e.refund ? "checked" : ""}> 환불 건입니다 (체크하면 아래 항목을 입력)</label></div>
      <div><label>환불 회원 등급</label><select name="refundGrade">${opt(OPTIONS.grades, e.refundGrade)}</select></div>
      <div><label>환불 금액 (원)</label><input name="refundAmount" inputmode="numeric" value="${e.refundAmount ? won(Math.abs(e.refundAmount)) : ""}"></div>
      <div><label>환불 날짜</label><input type="date" name="refundDate" value="${esc(e.refundDate)}"></div>
      <div class="full"><label>환불 사유</label><textarea name="refundReason">${esc(e.refundReason)}</textarea></div>
    </div>
    </div>
    <div class="err" id="cerr"></div>
    <div class="actions">${c ? `<button type="button" class="btn danger left" id="cdel">삭제</button>` : ""}
      <button type="button" class="btn ghost" id="ccancel">취소</button><button class="btn">저장</button></div>
  </form></div>`;
  const f = $("#cf");
  f.phone.onblur = () => f.phone.value = fmtPhone(f.phone.value);
  ["n_amount", "u_amount", "refundAmount"].forEach(k => f[k].onblur = () => f[k].value = f[k].value ? won(toNum(f[k].value)) : "");
  const phint = p => {
    const r = buildPeriod(f[p + "startDate"].value.trim(), f[p + "endDate"].value.trim(), Math.floor(Number(f[p + "vqty"].value)) || 0, f[p + "vunit"].value);
    $("#" + p + "phint").innerHTML = r.error || !r.period ? "" : `계약 기간: <b>${esc(r.period)}</b>`;
  };
  ["n_", "u_"].forEach(p => {
    [f[p + "startDate"], f[p + "endDate"]].forEach(el => el.oninput = () => {
      const d = el.value.replace(/\D/g, "").slice(0, 8);
      el.value = d.length > 6 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
      phint(p);
    });
    f[p + "vqty"].oninput = () => phint(p); f[p + "vunit"].onchange = () => phint(p); phint(p);
  });
  // 계약 분류에 따라 해당 구역만 입력 가능
  const syncType = () => {
    const up = f.contractType.value === "업셀";
    $("#secNew").classList.toggle("off", up); $("#secUp").classList.toggle("off", !up);
    $("#secNew").querySelectorAll("input,select,textarea").forEach(el => el.disabled = up);
    $("#secUp").querySelectorAll("input,select,textarea").forEach(el => el.disabled = !up);
  };
  f.contractType.onchange = syncType; syncType();
  const syncRef = () => f.querySelectorAll("[name=refundGrade],[name=refundAmount],[name=refundDate],[name=refundReason]").forEach(el => el.disabled = !f.refund.checked);
  f.refund.onchange = syncRef; syncRef();
  const syncPerm = () => {
    $("#permBox").style.display = (f.dbSource.value === "퍼미션" || f.x_permName.value) ? "" : "none";
    $("#srcBox").style.display = (f.dbSource.value === "기타" || f.x_srcDetail.value) ? "" : "none";
  };
  f.dbSource.onchange = syncPerm; syncPerm();
  const kinds = [f.kindYd, f.kindJg, f.kindMb];      // 용돈 / 잔금 / 계약 미보고는 하나만
  const syncPhone = () => {
    const any = kinds.some(k => k.checked);      // 용돈 / 잔금 / 계약 미보고 중 하나라도 체크하면 전화번호 없이 저장 가능
    f.phone.required = !any; const m = $("#phReq"); if (m) m.textContent = any ? "(구분 체크 시 공란 가능)" : "*";
    const w = $("#kindWarn"); if (w && w.dataset.need) w.style.display = any ? "none" : "";         // 구분을 체크하면 안내 숨김
    const il = $("#cf .issueline-kind"); if (il) il.style.display = any ? "none" : "";
  };
  kinds.forEach(b => { b.onchange = () => { if (b.checked) kinds.forEach(o => { if (o !== b) o.checked = false; }); syncPhone(); }; });
  syncPhone();
  $("#ccancel").onclick = closeModal;
  if (c) $("#cdel").onclick = async () => {
    if (!confirm(`'${c.name}' 회원을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    try { await deleteDoc(doc(db, "contracts", c.id)); closeModal(); toast("삭제되었습니다."); await loadMonth(); render(); }
    catch (er) { $("#cerr").textContent = "삭제 실패: " + (er.code || er.message); }
  };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const v = new FormData(f);
    const type = v.get("contractType"), P = type === "업셀" ? "u_" : "n_";
    if (!type) { alert("계약 분류(신규/업셀)를 선택하세요."); return; }
    const grades = v.getAll(type === "업셀" ? "grades_up" : "grades_new");
    const vqty = Math.floor(Number(v.get(P + "vqty"))) || 0, vunit = v.get(P + "vunit");
    const per = buildPeriod(v.get(P + "startDate").trim(), v.get(P + "endDate").trim(), vqty, vunit);
    if (per.error) { alert(per.error); return; }
    const date = v.get(type === "업셀" ? "u_date" : "date");
    if (!isDate(date)) { alert("입금 날짜를 입력하세요."); return; }
    const phone = fmtPhone(v.get("phone").trim());
    const refund = f.refund.checked, rAmt = Math.abs(toNum(v.get("refundAmount")));
    if (refund && !rAmt) { alert("환불 금액을 입력하세요."); return; }
    if (refund && !isDate(v.get("refundDate"))) { alert("환불 날짜를 입력하세요."); return; }
    const data = {
      ownerUid: isAdmin() ? v.get("owner") : (c ? c.ownerUid : me.uid),
      date, ym: date.slice(0, 7),
      name: v.get("name").trim(), phone, phoneKey: digits(phone),
      dbSource: v.get("dbSource"), status: v.get("status"), contractType: type,
      grades, grade: grades.join(", "),
      amount: toNum(v.get(P + "amount")),
      startDate: v.get(P + "startDate").trim(), endDate: v.get(P + "endDate").trim(), endFinal: per.endFinal,
      period: per.period || (c && !c.startDate ? c.period || "" : ""),
      voucherQty: vqty, voucherUnit: vqty ? vunit : "",
      voucher: vqty ? `${vqty}${vunit}` : (c && !c.voucherQty ? c.voucher || "" : ""),
      upsellNote: c ? c.upsellNote || "" : "", note: applyDbNote(v.get(P + "note"), { status: v.get("status"), src: v.get("dbSource"), perm: v.get("x_permName"), detail: v.get("x_srcDetail") },
        c ? { status: c.status, src: canonSrc(c.dbSource), perm: c.permName, detail: c.srcDetail } : null),
      kind: f.kindYd.checked ? "용돈" : f.kindJg.checked ? "잔금" : f.kindMb.checked ? "계약 미보고" : "",
      ownerTier: tierOfUid(isAdmin() ? v.get("owner") : (c ? c.ownerUid : me.uid)),
      refund, refundGrade: refund ? v.get("refundGrade") : "", refundAmount: refund ? rAmt : 0,
      refundDate: refund ? v.get("refundDate") : "", refundReason: refund ? v.get("refundReason").trim() : "",
      updatedAt: serverTimestamp()
    };
    EXTRA.forEach(([k, , t]) => { const x = String(v.get("x_" + k) ?? "").trim(); data[k] = t === "money" ? moneyVal(x) : x; });
    if (c && c.issue && data.kind) {                       // 구분을 체크했으면 [구분] 오류는 해소
      const rest = issueParts(c.issue).filter(x => !x.startsWith("[구분]"));
      data.issue = rest.join(" | ");
      data.issueOpen = c.issueOpen === true && rest.some(x => !INFO_TAGS.some(tg => x.startsWith(tg)));
    }
    if (f.issueDone?.checked) data.issueOpen = false;
    if (isAdmin() && c && data.ownerUid !== c.ownerUid) { data.transferName = deleteField(); data.transferLoginId = deleteField(); }
    try {
      if (c) await updateDoc(doc(db, "contracts", c.id), data);
      else { data.createdAt = serverTimestamp(); await addDoc(collection(db, "contracts"), data); }
      closeModal(); toast("저장되었습니다.");
      if (ym && data.ym !== ym) ym = data.ym;
      await loadMonth(); render();
    } catch (er) { console.error(er); $("#cerr").textContent = "저장 실패: " + (er.code || er.message); }
  };
}

/* ---------- CSV ---------- */
const csvQ = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
function downloadCsv(lines, name) {
  const blob = new Blob(["﻿" + lines.map(r => r.map(csvQ).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
function exportCsv(rows) {
  const head = ["입금 날짜", "담당자", "회원명", "전화번호", "DB 출처", "상태", "계약 분류", "등급 분류", "계약 금액", "환불", "계약 기간", "무료 바우처", "업셀 여부", "비고", "이관 중 대상", "환불 등급", "환불 금액", "환불 날짜", "환불 사유", ...EXTRA.map(x => x[1]), "구분"];
  downloadCsv([head, ...rows.map(c => [c.date, nameOf(c.ownerUid), c.name, c.phone, canonSrc(c.dbSource), c.status, c.contractType, c.grade, amt(c), isRefund(c) ? "환불" : "", c.period, c.voucher, c.upsellNote, c.note, c.transferLoginId ? `${c.transferName}(${c.transferLoginId})` : "", c.refundGrade || "", c.refund ? refAmt(c) : "", c.refundDate || "", c.refundReason || "", ...EXTRA.map(([k]) => c[k] ?? ""), c.kind || ""])], `회원목록_${ym || "전체"}.csv`);
}

/* ---------- 일별 콜량 입력 ---------- */
async function renderCalls() {
  if (isAdmin() && !callUid) callUid = (filterUid !== RESIGNED && filterUid) || users.find(u => u.role === "sales")?.uid || "";
  const owner = isAdmin() ? callUid : me.uid;
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  const days = Array.from({ length: last }, (_, i) => `${ym}-${pad(i + 1)}`);
  let list = [];
  if (owner) {
    try {
      const s = await getDocs(query(collection(db, "daily"), where("ownerUid", "==", owner), where("ym", "==", ym)));
      list = s.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (er) { console.error(er); toast("콜량을 불러오지 못했습니다: " + (er.code || er.message)); }
  }
  if (tab !== "calls") return;
  const byDate = new Map(list.map(x => [x.date, x]));
  const wd = d => "일월화수목금토"[new Date(d + "T00:00:00").getDay()];
  const today = todayStr();
  $("#view").innerHTML = `<div class="card">
    <div class="bar"><div><label>조회 월</label><input type="month" id="cYm" value="${ym}"></div>
      ${isAdmin() ? `<div><label>사원</label><select id="cUid"><option value="">선택하세요</option>${ownerOptions(callUid)}</select></div>` : ""}
      <button class="btn" id="cSave">저장</button></div>
    ${owner ? `<p class="muted" style="margin-top:0">날짜별 콜량(건)과 콜 시간(분)을 입력하고 <b>저장</b>을 누르세요. 비워 두면 0으로 처리됩니다. 입력 후 저장하지 않고 다른 화면으로 가면 사라집니다.</p>
    <div class="tblwrap"><table><thead><tr><th>날짜</th><th class="n">콜량 (건)</th><th class="n">콜 시간 (분)</th></tr></thead>
      <tbody>${days.map(d => { const x = byDate.get(d); return `<tr class="${d === today ? "today" : ""}"><td>${d.slice(5).replace("-", "/")} (${wd(d)})</td>
        <td class="n"><input type="number" min="0" class="cc" data-d="${d}" value="${x?.callCount ?? ""}" style="max-width:110px;text-align:right"></td>
        <td class="n"><input type="number" min="0" class="ct" data-d="${d}" value="${x?.callTime ?? ""}" style="max-width:110px;text-align:right"></td></tr>`; }).join("")}</tbody>
      <tfoot><tr><td>합계</td><td class="n" id="sumC"></td><td class="n" id="sumT"></td></tr></tfoot></table></div>`
    : `<p class="muted">입력할 사원을 선택하세요.</p>`}</div>`;
  $("#cYm").onchange = e => { if (!e.target.value) return; ym = e.target.value; renderCalls(); };
  if (isAdmin()) $("#cUid").onchange = e => { callUid = e.target.value; renderCalls(); };
  if (!owner) { $("#cSave").disabled = true; return; }
  const sums = () => {
    const sum = sel => [...$("#view").querySelectorAll(sel)].reduce((s, i) => s + toNum(i.value), 0);
    $("#sumC").textContent = won(sum("input.cc")); $("#sumT").textContent = won(sum("input.ct"));
  };
  sums(); $("#view").querySelectorAll("input.cc,input.ct").forEach(i => i.oninput = sums);
  const t = $("#view").querySelector("tr.today"); if (t) t.scrollIntoView({ block: "center" });
  $("#cSave").onclick = async () => {
    const ops = [];
    days.forEach(d => {
      const cc = toNum($(`input.cc[data-d="${d}"]`).value), ct = toNum($(`input.ct[data-d="${d}"]`).value);
      const old = byDate.get(d);
      if ((old?.callCount || 0) === cc && (old?.callTime || 0) === ct) return;
      ops.push(b => b.set(doc(db, "daily", `${owner}_${d}`), { ownerUid: owner, date: d, ym, callCount: cc, callTime: ct, updatedAt: serverTimestamp() }, { merge: true }));
    });
    if (!ops.length) return toast("바뀐 내용이 없습니다.");
    try { await commitOps(ops); toast(`${ops.length}일치를 저장했습니다.`); renderCalls(); }
    catch (er) { console.error(er); toast("저장 실패: " + (er.code || er.message)); }
  };
}

/* ---------- 영업 데이터 통계 (슈퍼 관리자 전용) ---------- */
const stx = { contracts: [], dailies: [], supply: new Map(), exec: [], uid: "" };
async function loadStatsData() {
  const [a, c, s, e] = await Promise.all([
    getDocs(query(collection(db, "contracts"), where("ym", "==", ym))),
    getDocs(query(collection(db, "daily"), where("ym", "==", ym))),
    getDocs(query(collection(db, "dbSupply"), where("ym", "==", ym))),
    getDoc(doc(db, "execStats", ym))
  ]);
  stx.contracts = a.docs.map(d => ({ id: d.id, ...d.data() }));
  stx.dailies = c.docs.map(d => ({ id: d.id, ...d.data() }));
  // 예전 이름('rt:급등포착훈련소' 등)으로 저장된 분배 수는 새 이름으로 합쳐서 읽는다.
  const remap = counts => { const o = {}; for (const [k, v] of Object.entries(counts || {})) { const i = k.indexOf(":"), key = k.slice(0, i + 1) + canonSrc(k.slice(i + 1)); o[key] = (o[key] || 0) + (Number(v) || 0); } return o; };
  stx.supply = new Map(s.docs.map(d => [d.data().ownerUid, remap(d.data().counts)]));
  stx.exec = e.exists() ? (e.data().rows || []) : [];
}
async function renderStats() {
  if (!isSuper()) { $("#view").innerHTML = `<div class="card">슈퍼 관리자만 볼 수 있습니다.</div>`; return; }
  $("#view").innerHTML = `<div class="card muted">불러오는 중…</div>`;
  try { await loadStatsData(); }
  catch (er) { console.error(er); $("#view").innerHTML = `<div class="card err">통계를 불러오지 못했습니다: ${esc(er.code || er.message)}<br>(보안 규칙을 최신으로 게시했는지 확인하세요)</div>`; return; }
  if (tab === "stats") drawStats();
}
function drawStats() {
  const isNew = c => !isNeg(c) && !isUpsell(c);               // 건수·신규 매출은 '신규' 계약만
  const ids = new Set(users.filter(u => u.role === "sales").map(u => u.uid));
  [...stx.contracts, ...stx.dailies].forEach(x => ids.add(x.ownerUid));
  stx.supply.forEach((_, k) => ids.add(k));
  const owners = [...ids].map(uid => ({ uid, name: nameOf(uid) })).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const sumOf = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const aggregate = list => {
    const cs = stx.contracts.filter(c => list.has(c.ownerUid)), ds = stx.dailies.filter(d => list.has(d.ownerUid));
    return {
      live: cs.filter(c => isNew(c) && c.status === "실시간").length, old: cs.filter(c => isNew(c) && c.status === "구디비").length,
      calls: sumOf(ds, d => d.callCount || 0), time: sumOf(ds, d => d.callTime || 0),
      nw: sumOf(cs.filter(isNew), posAmt), up: sumOf(cs.filter(c => !isNeg(c) && isUpsell(c)), posAmt), ref: sumOf(cs, refAmt)
    };
  };
  const supplyOf = uid => Object.values(stx.supply.get(uid) || {}).reduce((s, v) => s + (Number(v) || 0), 0);
  const z = v => v ? won(v) : "";
  const red = v => `<td class="n" style="color:var(--red)">${z(v)}</td>`;

  /* ① 사원별 */
  const tot = { sup: 0, live: 0, old: 0, calls: 0, time: 0, nw: 0, up: 0, ref: 0 };
  const rowsA = owners.map(o => {
    const a = aggregate(new Set([o.uid])), sup = supplyOf(o.uid);
    Object.keys(tot).forEach(k => tot[k] += k === "sup" ? sup : a[k]);
    return { o, a, sup };
  });
  const aCsv = [["담당자", "DB 총 공급수", "실시간 신규", "구디비 신규", "콜 수", "콜 시간(분)", "신규 매출", "업셀 금액", "환불 금액", "총합계"],
    ...rowsA.map(r => [r.o.name, r.sup, r.a.live, r.a.old, r.a.calls, r.a.time, r.a.nw, r.a.up, r.a.ref, r.a.nw + r.a.up + r.a.ref]),
    ["총계", tot.sup, tot.live, tot.old, tot.calls, tot.time, tot.nw, tot.up, tot.ref, tot.nw + tot.up + tot.ref]];

  /* ② 날짜별 (전체 또는 한 사원) */
  const sel = stx.uid && owners.some(o => o.uid === stx.uid) ? new Set([stx.uid]) : new Set(owners.map(o => o.uid));
  const [y, m] = ym.split("-").map(Number), last = new Date(y, m, 0).getDate();
  const dt = { live: 0, old: 0, calls: 0, time: 0, nw: 0, up: 0, ref: 0 };
  const bCsv = [["날짜", "실시간 수", "구디비 수", "콜량", "콜시간(분)", "신규 금액", "업셀 금액", "환불 금액", "총합계"]];
  const bodyB = Array.from({ length: last }, (_, i) => {
    const d = `${ym}-${pad(i + 1)}`;
    const cs = stx.contracts.filter(c => c.date === d && sel.has(c.ownerUid)), ds = stx.dailies.filter(x => x.date === d && sel.has(x.ownerUid));
    const v = {
      live: cs.filter(c => isNew(c) && c.status === "실시간").length, old: cs.filter(c => isNew(c) && c.status === "구디비").length,
      calls: sumOf(ds, x => x.callCount || 0), time: sumOf(ds, x => x.callTime || 0),
      nw: sumOf(cs.filter(isNew), posAmt), up: sumOf(cs.filter(c => !isNeg(c) && isUpsell(c)), posAmt), ref: sumOf(cs, refAmt)
    };
    Object.keys(dt).forEach(k => dt[k] += v[k]);
    bCsv.push([d, v.live, v.old, v.calls, v.time, v.nw, v.up, v.ref, v.nw + v.up + v.ref]);
    return `<tr><td>${d.slice(5).replace("-", "/")}</td><td class="n">${v.live || ""}</td><td class="n">${v.old || ""}</td><td class="n">${z(v.calls)}</td><td class="n">${z(v.time)}</td><td class="n">${z(v.nw)}</td><td class="n">${z(v.up)}</td>${red(v.ref)}<td class="n">${z(v.nw + v.up + v.ref)}</td></tr>`;
  }).join("");

  /* ③ DB 출처별 분배 수 / 실제 결제 수 */
  const groups = [["실시간", "rt", settings.realtime], ["구 DB", "old", settings.old]];
  const paid = (uid, status, src) => stx.contracts.filter(c => c.ownerUid === uid && isNew(c) && c.status === status && canonSrc(c.dbSource) === src).length;
  const cols = groups.flatMap(([, pre, list]) => list.map(s => ({ key: `${pre}:${s}`, src: s, status: pre === "rt" ? "실시간" : "구디비" })));
  const ctot = {}; cols.forEach(c => ctot[c.key] = { sup: 0, paid: 0 });
  const rowsC = owners.map(o => `<tr><td>${esc(o.name)}</td>${cols.map(c => {
    const sup = Number((stx.supply.get(o.uid) || {})[c.key]) || 0, pd = paid(o.uid, c.status, c.src);
    ctot[c.key].sup += sup; ctot[c.key].paid += pd;
    return `<td class="n"><input type="number" min="0" class="sp" data-u="${esc(o.uid)}" data-k="${esc(c.key)}" value="${sup || ""}" style="width:74px;text-align:right;padding:4px 6px"></td><td class="n">${pd || ""}</td>`;
  }).join("")}</tr>`).join("");

  /* ④ 본부 임원 */
  const exRows = stx.exec.length ? stx.exec : [];
  const exHtml = exRows.map((r, i) => `<tr data-i="${i}"><td><input class="ex-n" value="${esc(r.name)}" style="min-width:110px"></td>
    <td class="n"><input class="ex-new" inputmode="numeric" value="${r.newSales ? won(r.newSales) : ""}" style="text-align:right;min-width:120px"></td>
    <td class="n"><input class="ex-up" inputmode="numeric" value="${r.upsell ? won(r.upsell) : ""}" style="text-align:right;min-width:120px"></td>
    <td class="n ex-tot">${won((r.newSales || 0) + (r.upsell || 0))}</td>
    <td class="n"><input class="ex-sup" inputmode="numeric" value="${r.support ? won(r.support) : ""}" style="text-align:right;min-width:120px"></td>
    <td><button class="btn ghost sm" data-exdel="${i}">삭제</button></td></tr>`).join("");

  $("#view").innerHTML = `<div class="card">
    <div class="bar"><div><label>조회 월 (입금 날짜 기준)</label><input type="month" id="sYm" value="${ym}"></div>
      <div><label>날짜별 표에 보일 사원</label><select id="sUid"><option value="">전체 사원</option>${owners.map(o => `<option value="${esc(o.uid)}" ${o.uid === stx.uid ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select></div>
      <button class="btn ghost" id="csvA">사원별 CSV</button><button class="btn ghost" id="csvB">날짜별 CSV</button></div>
    <p class="muted" style="margin-top:0">모든 날짜는 <b>입금 날짜</b> 기준입니다. 신규 건수·신규 매출은 '신규' 계약만, 업셀은 계약 분류 '업셀', 환불은 계약 금액이 음수인 건입니다. 총합계 = 신규 + 업셀 + 환불(음수).</p>

    <h3 style="margin:14px 0 8px">${m}월 영업 사원 데이터 통계</h3>
    <div class="tblwrap"><table><thead><tr><th>담당자</th><th class="n">DB 총 공급수</th><th class="n">실시간 신규</th><th class="n">구디비 신규</th><th class="n">콜 수</th><th class="n">콜 시간(분)</th><th class="n">신규 매출</th><th class="n">업셀 금액</th><th class="n">환불 금액</th><th class="n">총합계</th></tr></thead>
      <tbody>${rowsA.map(r => `<tr><td>${esc(r.o.name)}</td><td class="n">${z(r.sup)}</td><td class="n">${r.a.live || ""}</td><td class="n">${r.a.old || ""}</td><td class="n">${z(r.a.calls)}</td><td class="n">${z(r.a.time)}</td><td class="n">${z(r.a.nw)}</td><td class="n">${z(r.a.up)}</td>${red(r.a.ref)}<td class="n">${z(r.a.nw + r.a.up + r.a.ref)}</td></tr>`).join("") || '<tr><td colspan="10" class="muted">데이터가 없습니다.</td></tr>'}</tbody>
      <tfoot><tr><td>총계</td><td class="n">${won(tot.sup)}</td><td class="n">${tot.live}</td><td class="n">${tot.old}</td><td class="n">${won(tot.calls)}</td><td class="n">${won(tot.time)}</td><td class="n">${won(tot.nw)}</td><td class="n">${won(tot.up)}</td><td class="n" style="color:var(--red)">${won(tot.ref)}</td><td class="n">${won(tot.nw + tot.up + tot.ref)}</td></tr></tfoot></table></div>

    <h3 style="margin:26px 0 8px">${m}월 날짜별 데이터 취합 <span class="muted" style="font-weight:400">· ${sel.size === 1 ? esc(nameOf([...sel][0])) : "전체 사원"}</span></h3>
    <div class="tblwrap"><table><thead><tr><th>날짜</th><th class="n">실시간 수</th><th class="n">구디비 수</th><th class="n">콜량</th><th class="n">콜시간(분)</th><th class="n">신규 금액</th><th class="n">업셀 금액</th><th class="n">환불 금액</th><th class="n">총합계</th></tr></thead>
      <tbody>${bodyB}</tbody>
      <tfoot><tr><td>합계</td><td class="n">${dt.live}</td><td class="n">${dt.old}</td><td class="n">${won(dt.calls)}</td><td class="n">${won(dt.time)}</td><td class="n">${won(dt.nw)}</td><td class="n">${won(dt.up)}</td><td class="n" style="color:var(--red)">${won(dt.ref)}</td><td class="n">${won(dt.nw + dt.up + dt.ref)}</td></tr></tfoot></table></div>

    <h3 style="margin:26px 0 8px">DB 데이터 총 통계 (DB 분배 수 / 실제 결제 수)</h3>
    <p class="muted" style="margin-top:0">'DB 분배 수'는 직접 입력하는 값입니다(사원별·DB 출처별·월별). '실제 결제 수'는 입력된 신규 계약에서 자동 집계됩니다. DB 출처 목록은 'DB 출처 설정'을 따릅니다.</p>
    <div class="tblwrap"><table><thead>
      <tr><th rowspan="3">영업사원명</th>${groups.map(([t, , l]) => `<th class="c" colspan="${l.length * 2}" style="background:#eef2ff">${t}</th>`).join("")}</tr>
      <tr>${cols.map(c => `<th class="c" colspan="2">${esc(c.src)}</th>`).join("")}</tr>
      <tr>${cols.map(() => '<th class="n">DB 분배 수</th><th class="n">실제 결제 수</th>').join("")}</tr></thead>
      <tbody>${rowsC || ""}</tbody>
      <tfoot><tr><td>합계</td>${cols.map(c => `<td class="n">${z(ctot[c.key].sup)}</td><td class="n">${z(ctot[c.key].paid)}</td>`).join("")}</tr></tfoot></table></div>
    <div class="actions"><button class="btn" id="supSave">DB 분배 수 저장</button></div>

    <h3 style="margin:26px 0 8px">${m}월 본부 임원 데이터 통계</h3>
    <div class="tblwrap"><table><thead><tr><th>담당자</th><th class="n">신규 매출</th><th class="n">업셀 금액</th><th class="n">총 금액</th><th class="n">매출지원 금액</th><th></th></tr></thead>
      <tbody id="exBody">${exHtml || '<tr><td colspan="6" class="muted">등록된 임원이 없습니다.</td></tr>'}</tbody>
      <tfoot><tr><td>총계</td><td class="n" id="exT1"></td><td class="n" id="exT2"></td><td class="n" id="exT3"></td><td class="n" id="exT4"></td><td></td></tr></tfoot></table></div>
    <div class="actions"><button class="btn ghost" id="exAdd">+ 임원 추가</button><button class="btn" id="exSave">임원 통계 저장</button></div>
  </div>`;

  $("#sYm").onchange = async e => { if (!e.target.value) return; ym = e.target.value; await renderStats(); };
  $("#sUid").onchange = e => { stx.uid = e.target.value; drawStats(); };
  $("#csvA").onclick = () => downloadCsv(aCsv, `영업사원통계_${ym}.csv`);
  $("#csvB").onclick = () => downloadCsv(bCsv, `날짜별통계_${ym}.csv`);

  // DB 분배 수 저장
  $("#supSave").onclick = async () => {
    const ops = [];
    owners.forEach(o => {
      const counts = {};
      $("#view").querySelectorAll(`input.sp[data-u="${CSS.escape(o.uid)}"]`).forEach(i => { const v = toNum(i.value); if (v) counts[i.dataset.k] = v; });
      if (!Object.keys(counts).length && !stx.supply.has(o.uid)) return;
      ops.push(b => b.set(doc(db, "dbSupply", `${ym}_${o.uid}`), { ym, ownerUid: o.uid, counts, updatedAt: serverTimestamp() }));
    });
    if (!ops.length) return toast("저장할 내용이 없습니다.");
    try { await commitOps(ops); toast("DB 분배 수를 저장했습니다."); await renderStats(); }
    catch (er) { console.error(er); toast("저장 실패: " + (er.code || er.message)); }
  };

  // 본부 임원
  const readEx = () => [...$("#exBody").querySelectorAll("tr[data-i]")].map(tr => ({
    name: tr.querySelector(".ex-n").value.trim(), newSales: toNum(tr.querySelector(".ex-new").value),
    upsell: toNum(tr.querySelector(".ex-up").value), support: toNum(tr.querySelector(".ex-sup").value)
  }));
  const exTotals = () => {
    const r = readEx();
    $("#exBody").querySelectorAll("tr[data-i]").forEach((tr, i) => tr.querySelector(".ex-tot").textContent = won(r[i].newSales + r[i].upsell));
    $("#exT1").textContent = won(sumOf(r, x => x.newSales)); $("#exT2").textContent = won(sumOf(r, x => x.upsell));
    $("#exT3").textContent = won(sumOf(r, x => x.newSales + x.upsell)); $("#exT4").textContent = won(sumOf(r, x => x.support));
  };
  exTotals();
  $("#exBody").oninput = exTotals;
  $("#exBody").onclick = e => { const b = e.target.closest("button[data-exdel]"); if (!b) return; stx.exec = readEx(); stx.exec.splice(+b.dataset.exdel, 1); drawStats(); };
  $("#exAdd").onclick = () => { stx.exec = [...(exRows.length ? readEx() : []), { name: "", newSales: 0, upsell: 0, support: 0 }]; drawStats(); };
  $("#exSave").onclick = async () => {
    const rows = readEx().filter(r => r.name);
    try { await setDoc(doc(db, "execStats", ym), { ym, rows, updatedAt: serverTimestamp() }); stx.exec = rows; toast("임원 통계를 저장했습니다."); drawStats(); }
    catch (er) { console.error(er); toast("저장 실패: " + (er.code || er.message)); }
  };
}

async function commitOps(ops) {
  for (let i = 0; i < ops.length; i += 200) { const b = writeBatch(db); ops.slice(i, i + 200).forEach(f => f(b)); await b.commit(); }
}
// 회원(cSnaps)·콜량(dSnaps) 문서를 to 담당자에게 옮기고 '이관 중' 표시를 지운다.
async function moveDocs(cSnaps, dSnaps, to) {
  const ops = [];
  cSnaps.forEach(x => ops.push(b => b.update(x.ref, { ownerUid: to, ownerTier: tierOfUid(to), updatedAt: serverTimestamp(), transferName: deleteField(), transferLoginId: deleteField() })));
  dSnaps.forEach(x => {
    const { transferName, transferLoginId, ...v } = x.data();
    const nid = `${to}_${v.date}`;
    if (nid === x.id) return;
    ops.push(b => b.set(doc(db, "daily", nid), { ...v, ownerUid: to }, { merge: true }));
    ops.push(b => b.delete(x.ref));
  });
  await commitOps(ops);
}
// from 담당자(ownerUid)의 회원·콜량 전체를 to 담당자에게 옮긴다.
async function reassign(from, to) {
  const [c, d] = await Promise.all([
    getDocs(query(collection(db, "contracts"), where("ownerUid", "==", from))),
    getDocs(query(collection(db, "daily"), where("ownerUid", "==", from)))
  ]);
  await moveDocs(c.docs, d.docs, to);
  return c.size;
}
// 계정 이름과 같은 '미가입 담당자'가 있으면 그 데이터를 계정으로 연결한다. (이름만 같은 경우는 호출 전에 확인을 받는다)
async function linkPendingFor(uid, name) {
  const p = pendings.find(x => nk(x.name) === nk(name));
  if (!p) return 0;
  const n = await reassign(PEND + p.name, uid);
  await deleteDoc(doc(db, "pending", p.id));
  return n;
}
// 이름+아이디로 이관 대상 계정을 찾는다.
function findTarget(name, loginId) {
  const u = users.find(x => x.loginId === String(loginId).trim().toLowerCase());
  if (!u) return { state: "none" };
  return { state: nk(u.name) === nk(name) ? "exact" : "mismatch", user: u };
}
// 계정이 이미 있으면 바로 이관, 없으면 '이관 중' 표시만 해 두었다가 계정 생성 때 자동 이관한다.
async function runTransfer({ contractIds, fromOwner, name, loginId }) {
  loginId = loginId.trim().toLowerCase();
  const t = findTarget(name, loginId);
  if (t.state === "mismatch") throw new Error(`아이디 ${loginId}의 사원 이름은 '${t.user.name}'입니다. 이름과 아이디가 일치하지 않습니다.`);
  if (t.state === "exact") {
    if (fromOwner === t.user.uid) throw new Error("현재 담당자와 같은 사원입니다.");
    let n;
    if (fromOwner) {
      n = await reassign(fromOwner, t.user.uid);
      if (fromOwner.startsWith(PEND)) { const p = pendings.find(x => PEND + x.name === fromOwner); if (p) await deleteDoc(doc(db, "pending", p.id)); }
    } else {
      await moveDocs(contractIds.map(id => ({ ref: doc(db, "contracts", id) })), [], t.user.uid); n = contractIds.length;
    }
    return `${n}건을 ${t.user.name}(${t.user.loginId})에게 이관했습니다.`;
  }
  let refs = [];
  if (fromOwner) {
    const [c, d] = await Promise.all([
      getDocs(query(collection(db, "contracts"), where("ownerUid", "==", fromOwner))),
      getDocs(query(collection(db, "daily"), where("ownerUid", "==", fromOwner)))
    ]);
    refs = [...c.docs, ...d.docs].map(x => x.ref);
  } else refs = contractIds.map(id => doc(db, "contracts", id));
  await commitOps(refs.map(r => b => b.update(r, { transferName: name, transferLoginId: loginId })));
  return `'담당자 이관 중'으로 표시했습니다. ${name}(${loginId}) 계정이 만들어지면 자동으로 이관됩니다.`;
}
function askTransfer(title, summary) {
  return new Promise(res => {
    $("#modalRoot").innerHTML = `<div class="modal"><form class="box" style="max-width:460px"><h2>${esc(title)}</h2>
      <p class="muted" style="margin-top:0">${summary}</p>
      <div class="grid"><div><label>옮길 사원 이름 *</label><input name="n" required autocomplete="off"></div>
      <div><label>옮길 사원 아이디 *</label><input name="i" required autocomplete="off" autocapitalize="none"></div></div>
      <div id="th" class="muted" style="margin-top:10px;min-height:44px"></div>
      <div class="actions"><button type="button" class="btn ghost" id="tc">취소</button><button class="btn">이관</button></div></form></div>`;
    const f = $("#modalRoot form");
    const vals = () => [f.n.value.trim().replace(/\s+/g, " "), f.i.value.trim().toLowerCase()];
    const upd = () => {
      const [n, i] = vals(); if (!n || !i) { $("#th").innerHTML = ""; return; }
      const t = findTarget(n, i);
      $("#th").innerHTML = t.state === "exact" ? `→ 기존 사원 <b>${esc(t.user.name)}</b> (${esc(t.user.loginId)})에게 바로 이관됩니다.`
        : t.state === "mismatch" ? `<span style="color:var(--red)">아이디 ${esc(i)}의 사원 이름은 '${esc(t.user.name)}'입니다. 이름과 아이디가 일치하지 않습니다.</span>`
        : `→ 아직 이 계정이 없습니다. <b>담당자 이관 중</b>으로 표시해 두고, <b>${esc(n)} / ${esc(i)}</b> 계정이 만들어지면 자동으로 이관됩니다.`;
    };
    f.n.oninput = upd; f.i.oninput = upd;
    $("#tc").onclick = () => { closeModal(); res(null); };
    f.onsubmit = e => {
      e.preventDefault(); const [n, i] = vals();
      if (findTarget(n, i).state === "mismatch") return upd();
      closeModal(); res({ name: n, loginId: i });
    };
  });
}
async function transferSelected() {
  if (!selected.size) return toast("이관할 회원을 먼저 체크하세요.");
  const t = await askTransfer("선택 회원 이관", `체크한 회원 <b>${selected.size}건</b>의 담당자를 옮깁니다. (일별 콜량 기록은 옮겨지지 않습니다)`);
  if (!t) return;
  try { const msg = await runTransfer({ contractIds: [...selected], ...t }); selected.clear(); await loadUsers(); await loadMonth(); render(); toast(msg); }
  catch (er) { console.error(er); toast("실패: " + (er.message || er.code)); }
}
async function transferOwner(fromUid) {
  const t = await askTransfer("담당자의 회원 전체 이관", `<b>${esc(nameOf(fromUid))}</b>의 모든 회원과 일별 콜량 기록을 옮깁니다.`);
  if (!t) return;
  try { const msg = await runTransfer({ fromOwner: fromUid, ...t }); await loadUsers(); renderUsers(); toast(msg); }
  catch (er) { console.error(er); toast("실패: " + (er.message || er.code)); }
}
async function cancelTransfer(loginId) {
  if (!confirm("이 '이관 중' 표시를 취소할까요? 회원은 지금 담당자에게 그대로 남습니다.")) return;
  try {
    const [c, d] = await Promise.all([
      getDocs(query(collection(db, "contracts"), where("transferLoginId", "==", loginId))),
      getDocs(query(collection(db, "daily"), where("transferLoginId", "==", loginId)))
    ]);
    await commitOps([...c.docs, ...d.docs].map(x => b => b.update(x.ref, { transferName: deleteField(), transferLoginId: deleteField() })));
    await loadUsers(); renderUsers(); toast("이관을 취소했습니다.");
  } catch (er) { toast("실패: " + (er.code || er.message)); }
}
// 새 계정이 만들어질 때, 이름+아이디가 일치하는 '이관 중' 회원을 넘겨받는다.
async function completeTransfers(uid, loginId, name) {
  const [c, d] = await Promise.all([
    getDocs(query(collection(db, "contracts"), where("transferLoginId", "==", loginId))),
    getDocs(query(collection(db, "daily"), where("transferLoginId", "==", loginId)))
  ]);
  const cs = c.docs.filter(x => nk(x.data().transferName) === nk(name)), ds = d.docs.filter(x => nk(x.data().transferName) === nk(name));
  await moveDocs(cs, ds, uid);
  return cs.length;
}
/* ---------- 사원 관리 ---------- */
function askName(title, cur, hint = "") {
  return new Promise(res => {
    $("#modalRoot").innerHTML = `<div class="modal"><form class="box" style="max-width:400px"><h2>${esc(title)}</h2>
      <div><label>이름</label><input name="n" value="${esc(cur)}" required></div>
      <p class="muted">${hint}</p>
      <div class="actions"><button type="button" class="btn ghost" id="nc">취소</button><button class="btn">확인</button></div></form></div>`;
    $("#nc").onclick = () => { closeModal(); res(null); };
    $("#modalRoot form").onsubmit = e => { e.preventDefault(); const v = e.target.n.value.trim().replace(/\s+/g, " "); closeModal(); res(v || null); };
  });
}
async function renameUser(uid) {
  const u = users.find(x => x.uid === uid); if (!u) return;
  if (!(isSuper() || u.role === "sales")) return toast("관리자 계정의 이름은 슈퍼 관리자만 바꿀 수 있습니다.");
  const nn = await askName("담당자 이름 변경", u.name, "이름만 바뀌고, 입력된 회원 데이터는 그대로 유지됩니다.");
  if (!nn || nn === u.name) return;
  if (users.some(x => x.uid !== uid && nk(x.name) === nk(nn))) return toast("같은 이름의 사원이 이미 있습니다.");
  try {
    await updateDoc(doc(db, "users", uid), { name: nn });
    if (uid === me.uid) { me.name = nn; $("#who").textContent = `${me.name} (${roleLabel(me.role)})`; }
    await loadUsers(); renderUsers();
    toast("이름을 변경했습니다.");
  } catch (er) { console.error(er); toast("실패: " + (er.code || er.message)); }
}
async function renamePending(id) {
  const p = pendings.find(x => x.id === id); if (!p) return;
  const nn = await askName("미가입 담당자 이름 변경", p.name, "이름(표기)만 바꿉니다. 계정이 있는(또는 만들 예정인) 사원에게 옮기려면 '회원 이관'을 사용하세요.");
  if (!nn || nn === p.name) return;
  try {
    const target = users.find(x => nk(x.name) === nk(nn));
    const other = pendings.find(x => x.id !== id && nk(x.name) === nk(nn));
    if (target) return toast("이미 계정이 있는 사원에게 옮기려면 '회원 이관'을 사용하세요.");
    const nm = other ? other.name : nn;
    if (!other) await setDoc(doc(db, "pending", pendId(nm)), { name: nm, createdAt: serverTimestamp() }, { merge: true });
    const n = await reassign(PEND + p.name, PEND + nm);
    await deleteDoc(doc(db, "pending", p.id));
    await loadUsers(); renderUsers();
    toast(`${n}건의 담당자 표기를 '${nn}'(으)로 바꿨습니다.`);
  } catch (er) { console.error(er); toast("실패: " + (er.code || er.message)); }
}
function renderUsers() {
  const manage = u => isSuper() || u.role === "sales";
  const roleOpts = isSuper()
    ? `<option value="sales">영업사원</option><option value="admin">일반 관리자</option><option value="super">슈퍼 관리자</option>`
    : `<option value="sales">영업사원</option>`;
  $("#view").innerHTML = `<div class="card">
    <h3 style="margin:0 0 10px">사원 계정 발급</h3>
    <form class="bar" id="uf">
      <div><label>아이디 (영문 소문자·숫자)</label><input name="id" pattern="[a-z0-9._-]{3,20}" required placeholder="예: kim01"></div>
      <div><label>이름 (담당자명)</label><input name="name" list="pnames" required>
        <datalist id="pnames">${pendings.map(p => `<option value="${esc(p.name)}">`).join("")}</datalist></div>
      <div><label>임시 비밀번호 (6자 이상)</label><input name="pw" minlength="6" required></div>
      <div><label>권한</label><select name="role">${roleOpts}</select></div>
      ${isSuper() ? '<div><label>등급 (영업사원만)</label><select name="tier"><option value="N">N (Normal)</option><option value="M">M (Manager)</option></select></div>' : ""}
      <button class="btn">계정 만들기</button>
    </form>
    <div class="muted">'담당자 이관 중'인 회원이 있으면, 이름·아이디가 똑같이 일치할 때 자동으로 이 계정에 넘어갑니다.${isSuper() ? "" : " (일반 관리자는 영업사원 계정만 만들 수 있습니다.)"}</div>
    <div class="err" id="uerr"></div>
    <h3 style="margin:18px 0 8px">사원 목록</h3>
    ${isSuper() ? '<p class="muted" style="margin:0 0 8px">등급 <b>M</b>(Manager) 영업사원은 <b>N</b>(Normal) 영업사원의 회원을 볼 수 있습니다(보기 전용). 등급은 영업사원 본인 화면에 표시되지 않습니다. <button class="btn ghost sm" id="tierSync">회원 데이터에 등급 반영(전체)</button></p>' : ""}
    <div class="bar" style="margin-bottom:8px">${[["재직", users.filter(u => !isResigned(u)).length], ["퇴사", users.filter(isResigned).length], ["전체", users.length]].map(([k, n]) => `<button class="btn sm ${userFilter === k ? "" : "ghost"}" data-uf="${k}">${k} ${n}</button>`).join("")}</div>
    <div class="tblwrap"><table><thead><tr><th>이름</th><th>아이디</th><th>권한</th>${isSuper() ? "<th>등급</th>" : ""}<th>상태</th><th></th></tr></thead>
    <tbody>${users.filter(u => userFilter === "전체" || (userFilter === "퇴사") === isResigned(u)).map(u => `<tr class="${isResigned(u) ? "resigned" : ""}"><td>${esc(u.name)}</td><td>${esc(u.loginId)}</td>
      <td>${isSuper() && u.uid !== me.uid ? `<select data-role="${u.uid}" style="width:auto;padding:4px 6px">${["sales", "admin", "super"].map(r => `<option value="${r}" ${u.role === r ? "selected" : ""}>${roleLabel(r)}</option>`).join("")}</select>` : roleLabel(u.role)}</td>
      ${isSuper() ? `<td>${u.role === "sales" ? `<select data-tier="${u.uid}" style="width:auto;padding:4px 6px"><option value="N" ${u.tier !== "M" ? "selected" : ""}>N</option><option value="M" ${u.tier === "M" ? "selected" : ""}>M</option></select>` : '<span class="muted">-</span>'}</td>` : ""}
      <td>${isResigned(u) ? '<span class="tag warn">퇴사</span>' : `<span class="tag ${u.active ? "ok" : "off"}">${u.active ? "사용중" : "중지"}</span>`}</td>
      <td>${manage(u) ? `<button class="btn ghost sm" data-ren="${u.uid}">이름 변경</button> ` : ""}<button class="btn ghost sm" data-tr="${u.uid}">회원 이관</button>
      ${u.uid === me.uid ? `<span class="muted">본인</span>` : manage(u) ? (isResigned(u) ? `<button class="btn ghost sm" data-resign="${u.uid}" data-to="0">복직</button>` : `<button class="btn ghost sm" data-uid="${u.uid}" data-act="${u.active ? 0 : 1}">${u.active ? "사용 중지" : "다시 사용"}</button> <button class="btn ghost sm" data-resign="${u.uid}" data-to="1">퇴사 처리</button>`) : ""}</td></tr>`).join("")}</tbody></table></div>
    ${pendings.length ? `<h3 style="margin:22px 0 8px">미가입 담당자 (엑셀로 올렸지만 아직 계정이 없음)</h3>
    <div class="tblwrap"><table><thead><tr><th>이름</th><th></th></tr></thead>
    <tbody>${pendings.map(p => `<tr><td>${esc(p.name)}</td><td><button class="btn ghost sm" data-trp="${esc(p.name)}">회원 이관</button> <button class="btn ghost sm" data-pen="${esc(p.id)}">이름 변경</button></td></tr>`).join("")}</tbody></table></div>` : ""}
    ${transfers.length ? `<h3 style="margin:22px 0 8px">담당자 이관 중 (대상 계정이 아직 없음)</h3>
    <div class="tblwrap"><table><thead><tr><th>대상 이름</th><th>대상 아이디</th><th class="n">회원 수</th><th>현재 담당자</th><th></th></tr></thead>
    <tbody>${transfers.map(t => `<tr><td>${esc(t.name)}</td><td>${esc(t.loginId)}</td><td class="n">${t.count}</td><td>${[...t.froms].map(f => esc(nameOf(f))).join(", ")}</td>
      <td><button class="btn ghost sm" data-tcx="${esc(t.loginId)}">이관 취소</button></td></tr>`).join("")}</tbody></table></div>
    <p class="muted">위 이름·아이디와 똑같이 계정을 만들면 회원이 자동으로 넘어갑니다.</p>` : ""}
    <p class="muted">사용 중지된 계정은 로그인할 수 없으며, 입력했던 데이터는 그대로 보관됩니다. 비밀번호를 잊은 사원은 새 아이디를 발급하고 기존 계정을 중지하세요.</p></div>`;

  $("#uf").onsubmit = async ev => {
    ev.preventDefault(); $("#uerr").textContent = "";
    const f = ev.target, id = f.id.value.trim().toLowerCase(), name = f.name.value.trim().replace(/\s+/g, " ");
    const role = isSuper() ? f.role.value : "sales";
    if (users.some(u => u.loginId === id)) { $("#uerr").textContent = "이미 사용 중인 아이디입니다."; return; }
    if (users.some(u => nk(u.name) === nk(name))) { $("#uerr").textContent = "같은 이름의 사원이 이미 있습니다."; return; }
    const bad = transfers.find(t => t.loginId === id && nk(t.name) !== nk(name));
    if (bad) { $("#uerr").textContent = `이 아이디로 이관 대기 중인 이름은 '${bad.name}'입니다. 이름을 맞춰 주세요.`; return; }
    // 관리자 로그인 상태를 유지하기 위해 별도의 앱 인스턴스로 계정을 만든다.
    const sec = initializeApp(firebaseConfig, "secondary-" + Date.now());
    const secAuth = getAuth(sec);
    try {
      const cred = await createUserWithEmailAndPassword(secAuth, emailOf(id), f.pw.value);
      await signOut(secAuth);
      await setDoc(doc(db, "users", cred.user.uid), { loginId: id, name, role, tier: (isSuper() && role === "sales" && f.tier.value === "M") ? "M" : "N", active: true, createdAt: serverTimestamp() });
      let n = await completeTransfers(cred.user.uid, id, name);
      if (pendings.some(p => nk(p.name) === nk(name)) && confirm(`엑셀로 올려 둔 미가입 담당자 '${name}'의 회원도 이 계정으로 옮길까요?\n(이름만 같은 다른 사람이면 [취소])`)) n += await linkPendingFor(cred.user.uid, name);
      toast(n ? `'${id}' 계정을 만들고, 회원 ${n}건을 이관했습니다.` : `'${id}' 계정이 만들어졌습니다.`);
      await loadUsers(); renderUsers();
    } catch (er) { console.error(er); $("#uerr").textContent = authMsg(er); }
  };
  $("#view").onclick = async e => {
    if (tab !== "users") return;
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "tierSync") {
      if (!confirm("모든 회원 데이터에 담당자의 현재 등급(M/N)을 반영할까요? (회원 수만큼 쓰기가 발생합니다)")) return;
      try {
        const all = await getDocs(collection(db, "contracts")); const ops = [];
        all.docs.forEach(x => { const tr = tierOfUid(x.data().ownerUid); if (x.data().ownerTier !== tr) ops.push(bb => bb.update(x.ref, { ownerTier: tr })); });
        await commitOps(ops); toast(ops.length ? `${ops.length}건에 등급을 반영했습니다.` : "이미 모두 반영되어 있습니다.");
      } catch (er) { console.error(er); toast("실패: " + (er.code || er.message)); }
      return;
    }
    if (b.dataset.uf) { userFilter = b.dataset.uf; return renderUsers(); }
    if (b.dataset.resign) {
      const to = b.dataset.to === "1";
      if (!confirm(to ? "퇴사 처리할까요?\n로그인이 중지되고 '퇴사' 사원으로 분류됩니다. 입력했던 회원 데이터는 그대로 보관됩니다." : "복직 처리할까요? 다시 로그인할 수 있게 됩니다.")) return;
      try { await updateDoc(doc(db, "users", b.dataset.resign), to ? { resigned: true, resignedAt: serverTimestamp(), active: false } : { resigned: false, active: true }); await loadUsers(); renderUsers(); toast(to ? "퇴사 처리했습니다." : "복직 처리했습니다."); }
      catch (er) { toast("실패: " + (er.code || er.message)); }
      return;
    }
    if (b.dataset.ren) return renameUser(b.dataset.ren);
    if (b.dataset.pen) return renamePending(b.dataset.pen);
    if (b.dataset.tr) return transferOwner(b.dataset.tr);
    if (b.dataset.trp) return transferOwner(PEND + b.dataset.trp);
    if (b.dataset.tcx) return cancelTransfer(b.dataset.tcx);
    if (b.dataset.uid) {
      const active = b.dataset.act === "1";
      if (!active && !confirm("이 사원의 로그인을 중지할까요?")) return;
      try { await updateDoc(doc(db, "users", b.dataset.uid), { active }); await loadUsers(); renderUsers(); toast("변경되었습니다."); }
      catch (er) { toast("실패: " + (er.code || er.message)); }
    }
  };
  $("#view").onchange = async e => {
    if (tab !== "users") return;
    const ts = e.target.closest("select[data-tier]");
    if (ts) {
      const u = users.find(x => x.uid === ts.dataset.tier);
      if (!confirm(`'${u.name}' 사원의 등급을 ${ts.value}(으)로 바꿀까요?`)) { renderUsers(); return; }
      try {
        await updateDoc(doc(db, "users", u.uid), { tier: ts.value });
        const cs = await getDocs(query(collection(db, "contracts"), where("ownerUid", "==", u.uid)));
        await commitOps(cs.docs.map(x => b => b.update(x.ref, { ownerTier: ts.value })));
        await loadUsers(); renderUsers(); toast(`등급을 ${ts.value}(으)로 바꾸고 회원 ${cs.size}건에 반영했습니다.`);
      } catch (er) { console.error(er); toast("실패: " + (er.code || er.message)); renderUsers(); }
      return;
    }
    const s = e.target.closest("select[data-role]"); if (!s) return;
    if (!confirm(`권한을 '${roleLabel(s.value)}'(으)로 바꿀까요?`)) { renderUsers(); return; }
    try { await updateDoc(doc(db, "users", s.dataset.role), { role: s.value }); await loadUsers(); renderUsers(); toast("권한을 변경했습니다."); }
    catch (er) { toast("실패: " + (er.code || er.message)); renderUsers(); }
  };
}

/* ---------- 오류 확인 탭 (관리자) ---------- */
let issueType = "", issueSearch = "", issueSel = new Set();
const issueTag = s => (/^\[([^\]]+)\]/.exec(s) || [])[1] || "기타";
async function renderIssues() {
  if (!isAdmin()) return;
  let list = [];
  try {
    const s = await getDocs(query(collection(db, "contracts"), where("issueOpen", "==", true)));
    list = s.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (er) { console.error(er); toast("불러오지 못했습니다: " + (er.code || er.message)); }
  if (tab !== "issues") return;
  list = list.filter(issueOpenNow);          // 구분이 이미 체크된 건의 [구분] 오류는 제외
  issuesData = list;
  const counts = new Map();
  list.forEach(c => new Set(issueParts(c.issue, c.kind).map(issueTag)).forEach(k => counts.set(k, (counts.get(k) || 0) + 1)));
  const kw = issueSearch.trim().toLowerCase();
  const rows = list
    .filter(c => !issueType || issueParts(c.issue, c.kind).some(x => issueTag(x) === issueType))
    .filter(c => !kw || `${c.name} ${c.phone} ${nameOf(c.ownerUid)}`.toLowerCase().includes(kw))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  [...issueSel].forEach(id => { if (!rows.some(c => c.id === id)) issueSel.delete(id); });
  $("#view").innerHTML = `<div class="card">
    <div class="bar">
      <div><label>오류 유형</label><select id="iType"><option value="">전체 (${list.length}건)</option>${[...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<option value="${esc(k)}" ${k === issueType ? "selected" : ""}>${esc(k)} (${n})</option>`).join("")}</select></div>
      <div class="grow"><label>검색 (회원명·전화·담당자)</label><input id="iSearch" value="${esc(issueSearch)}"></div>
      <button class="btn" id="iDone">선택 확인 완료</button></div>
    <p class="muted" style="margin-top:0">통합 시트를 가져올 때 두 파일이 서로 맞지 않거나 확인이 필요하다고 표시된 건입니다. 행을 누르면 수정 창이 열리고, 고친 뒤 '확인했습니다'를 체크하면 목록에서 빠집니다.</p>
    <div class="tblwrap"><table><thead><tr><th><input type="checkbox" id="iAll" style="width:auto"></th><th>입금 날짜</th><th>담당자</th><th>회원명</th><th>전화번호</th><th class="n">금액</th><th>오류 내용</th></tr></thead>
      <tbody>${rows.map(c => `<tr class="click" data-id="${c.id}"><td class="sel"><input type="checkbox" data-isel="${c.id}" style="width:auto" ${issueSel.has(c.id) ? "checked" : ""}></td>
        <td>${esc(c.date)}</td><td>${esc(nameOf(c.ownerUid))}</td><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td class="n">${won(amt(c))}</td>
        <td style="white-space:normal;min-width:360px">${issueParts(c.issue, c.kind).map(x => `<div class="issueline"><span class="warnico">⚠</span> ${esc(x)}</div>`).join("")}</td></tr>`).join("") || `<tr><td colspan="7" class="muted" style="padding:24px;text-align:center">확인할 오류가 없습니다.</td></tr>`}</tbody></table></div></div>`;
  $("#iType").onchange = e => { issueType = e.target.value; renderIssues(); };
  $("#iSearch").oninput = e => { issueSearch = e.target.value; const pos = e.target.selectionStart; renderIssues().then(() => { const i = $("#iSearch"); i.focus(); i.setSelectionRange(pos, pos); }); };
  $("#iAll").onchange = e => { rows.forEach(c => e.target.checked ? issueSel.add(c.id) : issueSel.delete(c.id)); $("#view").querySelectorAll("input[data-isel]").forEach(cb => cb.checked = e.target.checked); };
  $("#view").querySelectorAll("input[data-isel]").forEach(cb => cb.onclick = () => cb.checked ? issueSel.add(cb.dataset.isel) : issueSel.delete(cb.dataset.isel));
  $("#iDone").onclick = async () => {
    const ids = [...issueSel]; if (!ids.length) return toast("확인 완료할 건을 체크하세요.");
    if (!confirm(`${ids.length}건을 확인 완료 처리할까요? (오류 표시만 해제되고 내용은 바뀌지 않습니다)`)) return;
    try { await commitOps(ids.map(id => b => b.update(doc(db, "contracts", id), { issueOpen: false }))); issueSel.clear(); toast(`${ids.length}건을 확인 완료했습니다.`); await loadMonth(); renderIssues(); }
    catch (er) { console.error(er); toast("실패: " + (er.code || er.message)); }
  };
  $("#view").querySelector("tbody").onclick = e => {
    if (e.target.closest("td.sel") || e.target.closest("input")) return;
    const tr = e.target.closest("tr[data-id]"); if (!tr) return;
    const c = issuesData.find(x => x.id === tr.dataset.id); if (c) openForm(c);
  };
}
let issuesData = [];

/* ---------- 통합 시트 가져오기 (관리자: 담당자 열 기준으로 여러 사원 한 번에) ---------- */
function openBulkImport() {
  $("#modalRoot").innerHTML = `<div class="modal"><div class="box" style="max-width:860px">
    <h2>통합 시트 가져오기</h2>
    <p class="muted" style="margin:0 0 10px">'영업관리_통합시트.xlsx'처럼 <b>담당자</b> 열이 있는 시트를 선택하세요. 담당자별로 회원이 저장되고(계정이 없는 담당자는 '미가입'으로 보관), '확인 필요' 내용이 있는 건은 오류 탭에 표시됩니다. 이미 있는 건(전화번호·날짜·분류·금액 동일)은 건너뜁니다.</p>
    <div class="bar"><div class="grow"><label>엑셀 파일 (.xlsx)</label><input type="file" id="bf" accept=".xlsx,.xls"></div>
      <div id="bsheetWrap" class="hidden"><label>시트</label><select id="bsheet"></select></div></div>
    <div id="bprev" class="muted"></div><div class="err" id="berr"></div>
    <div class="actions"><button type="button" class="btn ghost" id="bcancel">닫기</button><button type="button" class="btn" id="bgo" disabled>가져오기</button></div></div></div>`;
  $("#bcancel").onclick = closeModal;
  let wb = null, todo = [];
  const keyOf = (phone, name, date, type, amount) => `${digits(phone) || name}|${date}|${type || "신규"}|${amount || 0}`;
  async function readSheet() {
    $("#berr").textContent = ""; $("#bgo").disabled = true; $("#bprev").innerHTML = "읽는 중...";
    const sheetSel = $("#bsheet").value, per = [], allRows = []; let res;
    for (const n of (sheetSel === "*" ? wb.SheetNames : [sheetSel])) {
      const x = parseSheet(wb, n, new Date().getFullYear());
      if (x.error) { if (sheetSel !== "*") res = x; continue; }
      per.push(`${n} ${x.rows.length}행${x.insp ? " · 검수시트 형식" : ""}`); allRows.push(...x.rows);
    }
    if (!res) res = (allRows.length || sheetSel !== "*") ? { rows: allRows } : { error: "'회원명' 열이 있는 시트를 찾지 못했습니다." };
    if (res.error) { $("#bprev").textContent = ""; $("#berr").textContent = res.error; return; }
    let ex;
    try { ex = await getDocs(collection(db, "contracts")); } catch (er) { $("#berr").textContent = "기존 데이터 확인 실패: " + (er.code || er.message); return; }
    const have = new Set(ex.docs.map(d => { const v = d.data(); return keyOf(v.phone, v.name, v.date, v.contractType, v.amount); }));
    const seen = new Set(), by = new Map(); let dup = 0, bad = 0, nodate = 0;
    todo = [];
    res.rows.forEach(r => {
      if (!r.name) { bad++; return; }
      if (!isDate(r.date)) { nodate++; return; }
      const k = keyOf(r.phone, r.name, r.date, r.contractType, r.amount);
      const ko = `${k}|${nk(r.owner)}`;          // 같은 건이라도 담당자가 다르면 별건(공동 실적 등)으로 본다
      if (have.has(k) || seen.has(ko)) { dup++; return; }
      seen.add(ko); r.owner = r.owner || "담당자미상";
      // DB 출처가 설정 목록에 없어도 오류로 보지 않는다 (수정 창에서 '(미등록)'으로 표시됨)
      todo.push(r);
      by.set(r.owner, (by.get(r.owner) || 0) + 1);
    });
    const iss = todo.filter(r => issueFields(r.issue).issueOpen).length;
    $("#bprev").innerHTML = `<div class="muted" style="margin-bottom:6px">읽은 시트: ${esc(per.join(" / "))}</div><div class="sum"><div><span class="muted">읽은 행</span><b>${res.rows.length}</b></div><div><span class="muted">새로 저장</span><b>${todo.length}</b></div><div><span class="muted">이미 있음(제외)</span><b>${dup}</b></div><div><span class="muted">날짜·이름 없음(제외)</span><b>${nodate + bad}</b></div><div><span class="muted">오류 표시</span><b style="color:var(--warn)">${iss}</b></div></div>
      <div class="tblwrap" style="max-height:260px;overflow:auto"><table><thead><tr><th>담당자</th><th class="n">건수</th><th>계정</th></tr></thead><tbody>${[...by].sort((a, b) => b[1] - a[1]).map(([n, c]) => { const u = users.find(x => nk(x.name) === nk(n)); return `<tr><td>${esc(n)}</td><td class="n">${c}</td><td>${u ? `<span class="tag ok">${esc(u.loginId)}${isResigned(u) ? " · 퇴사" : ""}</span>` : '<span class="tag warn">미가입(이름으로 보관)</span>'}</td></tr>`; }).join("")}</tbody></table></div>`;
    $("#bgo").disabled = !todo.length; $("#bgo").textContent = todo.length ? `${todo.length}건 가져오기` : "가져오기";
  }
  $("#bf").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      await loadXlsxLib();
      wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true, cellStyles: true });
      $("#bsheet").innerHTML = (wb.SheetNames.length > 1 ? '<option value="*">모든 시트 한꺼번에</option>' : "") + wb.SheetNames.map(n => `<option>${esc(n)}</option>`).join("");
      if (wb.SheetNames.includes("영업관리")) $("#bsheet").value = "영업관리";
      $("#bsheetWrap").classList.toggle("hidden", wb.SheetNames.length < 2);
      readSheet();
    } catch (er) { console.error(er); $("#berr").textContent = "파일을 읽지 못했습니다: " + (er.message || er); }
  };
  $("#bsheet").onchange = readSheet;
  $("#bgo").onclick = async () => {
    $("#bgo").disabled = true; $("#berr").textContent = "";
    try {
      await loadUsers();
      const uidOf = new Map(), ops = [];
      [...new Set(todo.map(r => r.owner))].forEach(n => {
        const u = users.find(x => nk(x.name) === nk(n));
        if (u) uidOf.set(n, u.uid);
        else { uidOf.set(n, PEND + n); ops.push(b => b.set(doc(db, "pending", pendId(n)), { name: n, createdAt: serverTimestamp() }, { merge: true })); }
      });
      todo.forEach(r => {
        const data = {
          ownerUid: uidOf.get(r.owner), ownerTier: tierOfUid(uidOf.get(r.owner)), date: r.date, ym: r.date.slice(0, 7), name: r.name, phone: r.phone, phoneKey: digits(r.phone),
          dbSource: r.dbSource, status: r.status, contractType: r.contractType, grades: r.grades, grade: r.grade,
          amount: r.amount, refund: !!r.refund, refundAmount: r.refundAmount || 0, refundDate: r.refundDate || "", refundGrade: r.refundGrade || "", refundReason: r.refundReason || "",
          period: r.period, startDate: r.startDate, endDate: r.endDate, endFinal: r.endFinal, voucher: r.voucher, upsellNote: r.upsellNote, note: r.note,
          ...issueFields(r.issue), ...extraOf(r), createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        };
        ops.push(b => b.set(doc(collection(db, "contracts")), data));
      });
      await commitOps(ops);
      closeModal(); toast(`${todo.length}건을 가져왔습니다.`);
      ym = ""; filterUid = ""; await loadUsers(); await loadMonth(); render();
    } catch (er) { console.error(er); $("#berr").textContent = "저장 실패: " + (er.code || er.message); $("#bgo").disabled = false; }
  };
}

/* ---------- DB 출처 설정 (슈퍼 관리자) ---------- */
let draft = null;
function renderSettings() {
  if (!isSuper()) { $("#view").innerHTML = `<div class="card">슈퍼 관리자만 사용할 수 있습니다.</div>`; return; }
  if (!draft) draft = { list: [...allSources()] };
  $("#view").innerHTML = `<div class="card">
    <h3 style="margin:0 0 4px">DB 출처 목록</h3>
    <p class="muted" style="margin:0 0 10px">여기에 등록한 DB 출처는 상태가 '실시간'이든 '구디비'든 모두 선택할 수 있습니다.</p>
    <div class="chips">${draft.list.map((n, i) => `<span class="chip">${esc(n)}<button data-rm="${i}" title="삭제">×</button></span>`).join("") || '<span class="muted">비어 있음</span>'}</div>
    <div class="bar" style="margin:10px 0 0"><div class="grow"><input id="sadd" placeholder="DB 출처 이름 입력 후 Enter"></div><button class="btn ghost" id="saddbtn">추가</button></div>
    <div class="err" id="serr"></div>
    <div class="actions"><button class="btn ghost" id="sdef" title="firebase-config.js의 기본 목록을 화면에 불러옵니다(저장 전까지 적용되지 않음)">엑셀 기준 목록 불러오기</button><button class="btn ghost" id="sreset">되돌리기</button><button class="btn" id="ssave">저장</button></div>
    <p class="muted">이미 입력된 회원 데이터는 바뀌지 않으며, 앞으로 저장하는 회원부터 이 목록에서 고릅니다. 'DB 분배 수' 통계는 실시간·구디비 각각 이 목록으로 표시됩니다.</p></div>`;
  const add = () => {
    const inp = $("#sadd"), n = inp.value.trim().replace(/\s+/g, " ");
    if (!n) return;
    if (n.includes(",")) { $("#serr").textContent = "이름에 쉼표(,)는 쓸 수 없습니다."; return; }
    if (!draft.list.includes(n)) draft.list.push(n);
    renderSettings(); $("#sadd").focus();
  };
  $("#sadd").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); add(); } };
  $("#saddbtn").onclick = add;
  $("#view").querySelectorAll("button[data-rm]").forEach(b => b.onclick = () => { draft.list.splice(+b.dataset.rm, 1); renderSettings(); });
  $("#sdef").onclick = () => { draft = { list: [...unifySrc(DEFAULT_DB.realtime, DEFAULT_DB.old).realtime] }; renderSettings(); toast("목록을 불러왔습니다. [저장]을 눌러야 적용됩니다."); };
  $("#sreset").onclick = () => { draft = null; renderSettings(); };
  $("#ssave").onclick = async () => {
    if (!draft.list.length) { $("#serr").textContent = "DB 출처는 최소 1개 이상 필요합니다."; return; }
    try {
      await setDoc(doc(db, "settings", "db"), { realtime: draft.list, old: draft.list, updatedAt: serverTimestamp(), updatedBy: me.uid });
      settings = unifySrc(draft.list, draft.list);
      toast("DB 출처 설정을 저장했습니다.");
    } catch (er) { console.error(er); $("#serr").textContent = "저장 실패: " + (er.code || er.message); }
  };
}

/* ---------- 비밀번호 변경 ---------- */
$("#btnPw").onclick = () => {
  $("#modalRoot").innerHTML = `<div class="modal"><form class="box" id="pf" style="max-width:380px"><h2>비밀번호 변경</h2>
    <div style="margin-bottom:10px"><label>현재 비밀번호</label><input type="password" name="cur" required></div>
    <div><label>새 비밀번호 (6자 이상)</label><input type="password" name="nw" minlength="6" required></div>
    <div class="err" id="perr"></div>
    <div class="actions"><button type="button" class="btn ghost" id="pcancel">취소</button><button class="btn">변경</button></div></form></div>`;
  $("#pcancel").onclick = closeModal;
  $("#pf").onsubmit = async ev => {
    ev.preventDefault(); const f = ev.target;
    try {
      const u = auth.currentUser;
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, f.cur.value));
      await updatePassword(u, f.nw.value);
      closeModal(); toast("비밀번호가 변경되었습니다.");
    } catch (er) { $("#perr").textContent = authMsg(er); }
  };
};

/* ======================================================================
   엑셀 가져오기 (xlsx 업로드 → 미리보기 → 저장)
   ====================================================================== */
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
function loadXlsxLib() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = XLSX_URL; s.onload = res;
    s.onerror = () => rej(new Error("엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요."));
    document.head.appendChild(s);
  });
}
const INFO_TAGS = ["[컨텐츠 상품]"];                       // 참고용 표시 — 오류로 열어 두지 않음
const KIND_MSG = "[구분] 비고에 '용돈'이 있거나 등급이 비어 있습니다. 용돈 / 잔금 / 계약 미보고를 체크 박스로 구분해 주세요.";
// 예전에 저장된 [구분] 안내도 새 문구로 보여 준다.
// kind(용돈 / 잔금 / 계약 미보고)가 이미 체크된 건은 [구분] 오류를 아예 빼고 본다.
const issueParts = (s, kind) => String(s || "").split(" | ").map(x => x.trim()).filter(Boolean).filter(x => !(kind && x.startsWith("[구분]"))).map(x => x.startsWith("[구분]") ? KIND_MSG : x);
const issueOpenNow = c => c.issueOpen === true && issueParts(c.issue, c.kind).some(x => !INFO_TAGS.some(tg => x.startsWith(tg)));
const issueFields = s => { const parts = issueParts(s); return parts.length ? { issue: parts.join(" | "), issueOpen: parts.some(x => !INFO_TAGS.some(tg => x.startsWith(tg))) } : {}; };
const normH = s => String(s ?? "").replace(/\s/g, "").toLowerCase();
const HEADER_ALIASES = {
  date: ["입금날짜", "신규날짜", "날짜"], callCount: ["콜량"], callTime: ["콜시간"], name: ["회원명", "이름"],
  phone: ["전화번호", "연락처", "휴대폰"], dbSource: ["db출처", "db"], status: ["상태","상태(실시간/구디비)"], contractType: ["계약분류"],
  grade: ["등급분류", "등급"], amount: ["계약금액", "신규금액", "입금금액"], period: ["계약기간"], voucher: ["무료바우처"],
  upsellNote: ["업셀여부"], note: ["비고"],
  startD: ["계약시작일"], endD: ["계약종료일"], refundAmount: ["환불금액"], refundDate: ["환불날짜"], refundReason: ["환불사유"],
  owner: ["담당자"], issue: ["확인필요(오타·불일치)", "확인필요"],
  upsellDate: ["업셀날짜"], upsellAmount: ["업셀금액"]       // 예전 양식(업셀을 같은 행에 적던 시트) 호환
};
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function cellDate(v, refYear) {
  if (v instanceof Date && !isNaN(v)) return ymd(new Date(v.getTime() + 12 * 3600 * 1000));
  if (typeof v === "number" && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  const s = String(v ?? "").trim(); if (!s) return "";
  let m = s.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/); if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/(\d{1,2})\s*[./월-]\s*(\d{1,2})\s*일?$/); if (m) return `${refYear}-${pad(+m[1])}-${pad(+m[2])}`;
  return "";
}
function parseSheet(wb, sheetName, refYear) {
  const ws = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "", blankrows: true });
  const txt = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: true });
  const r0 = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.r : 0;      // 실제 시트 행 번호 = r0 + 인덱스 + 1
  const hi = raw.slice(0, 15).findIndex(r => r.some(c => normH(c) === "회원명"));
  if (hi < 0) return { error: "'회원명' 열이 있는 머리글 행을 찾지 못했습니다. 회원 목록 시트를 선택해 주세요." };
  const hn = raw[hi].map(normH);
  // 'FVS 계약 검수시트' 형식: '분류'(신규/업셀)와 '계약분류'(등급)가 따로 있고 '등급분류'는 없다.
  const insp = hn.includes("분류") && hn.includes("계약분류") && !hn.includes("등급분류") && !hn.includes("등급");
  const AL = { ...HEADER_ALIASES, kind: ["구분"] };
  EXTRA.forEach(([k, , , al]) => { if (al.length) AL[k] = al; });
  if (insp) Object.assign(AL, {
    date: ["입금일", "입금날짜"], phone: ["회원번호", "전화번호", "연락처", "휴대폰"], status: ["실시간/구디비", "상태"],
    contractType: ["분류"], grade: ["계약분류"], period: ["계약서기간", "계약기간"], refundAmount: ["환불금액", "환불"]
  });
  const col = {}, ownerCols = [];                 // 담당자 머리글이 두 번 나오는 시트(갈산)는 값이 있는 쪽을 쓴다
  raw[hi].forEach((h, i) => {
    for (const [k, al] of Object.entries(AL)) if (col[k] === undefined && al.includes(normH(h))) col[k] = i;
    if (normH(h) === "담당자") ownerCols.push(i);
  });
  // 검수시트는 용돈 행을 진한 파랑(0B5394), 잔금 행을 검정으로 칠해 둔다. 계약분류 칸의 배경색으로 구분을 읽는다.
  const fillKind = rr => {
    if (!insp || col.grade === undefined) return "";
    const f = ws[XLSX.utils.encode_cell({ r: r0 + rr, c: col.grade })]?.s;
    const rgb = String(f?.fgColor?.rgb || "").toUpperCase().slice(-6);
    return f?.patternType !== "solid" ? "" : rgb === "0B5394" ? "용돈" : rgb === "000000" ? "잔금" : "";
  };
  const rows = [];
  for (let r = hi + 1; r < raw.length; r++) {
    const g = k => col[k] === undefined ? "" : raw[r][col[k]];
    const t = k => col[k] === undefined ? "" : String(txt[r]?.[col[k]] ?? "").trim();
    const name = String(g("name") ?? "").trim();
    if (!name && !t("phone")) continue;
    let phone = t("phone"); const dg = digits(phone);
    phone = (dg.length === 10 && dg.startsWith("10")) ? fmtPhone("0" + dg) : fmtPhone(phone);
    const grades = String(g("grade")).split(/[,，/]/).map(x => x.trim()).filter(Boolean);
    const date = cellDate(g("date"), refYear);
    const sd = cellDate(g("startD"), refYear), ed = cellDate(g("endD"), refYear);
    let pp = (sd && ed && ed >= sd) ? { startDate: sd, endDate: ed, endFinal: ed, period: `${sd} ~ ${ed}` } : parsePeriodText(t("period"));
    // 검수시트의 '계약서 기간'이 일수(30, 90, 365 …)면 입금일부터 그 일수만큼으로 계산한다.
    const days = insp && typeof g("period") === "number" ? Math.round(g("period")) : 0;
    if (!pp && days > 0 && isDate(date)) { const e = addSpan(date, days, "일"); pp = { startDate: date, endDate: e, endFinal: e, period: `${date} ~ ${e}` }; }
    const rfAmt = Math.abs(toNum(g("refundAmount"))), rfDate = cellDate(g("refundDate"), refYear);
    // 부가 항목(지점·결제방법·잔금·검수 일자·퍼미션 이름 등)
    const xv = (k, ty) => {
      const v = g(k);
      if (v instanceof Date && !isNaN(v)) return cellDate(v, refYear);
      if (ty === "money") return typeof v === "number" ? v : moneyVal(t(k));
      return typeof v === "number" ? String(v) : t(k);
    };
    const ex = {};
    EXTRA.forEach(([k, , ty, al]) => { if (al.length) ex[k] = xv(k, ty); });
    // DB 출처 / 비고
    const dbRaw = t("dbSource"), status = t("status");
    const dbSource = canonSrc(dbRaw);
    const noteRaw = String(g("note") ?? "").trim();
    // 기타 DB: 비고의 'DB출처 : 차트픽 구디비'에서 이름(차트픽)을 읽어 둔다. (차프로(블)은 기타로 바꾸되 원래 이름을 남긴다)
    if (!ex.srcDetail && dbSource === "기타") {
      const m = /DB\s*출처\s*:\s*([^/]+)/.exec(noteRaw);
      ex.srcDetail = dbRaw === "차프로(블)" ? "차프로(블)" : m ? m[1].replace(/\s*(실시간|구디비)\s*$/, "").trim() : "";
    }
    const note = applyDbNote(noteRaw, { status, src: dbSource, perm: ex.permName, detail: ex.srcDetail }, null);
    // 구분(용돈/잔금)과 계약 분류
    const kind = insp ? fillKind(r) : (["용돈", "잔금", "계약 미보고"].includes(t("kind")) ? t("kind") : "");
    let ctype = t("contractType") || "신규", typeRaw = "";
    const ip = [];
    if (insp) {
      typeRaw = t("contractType");
      if (typeRaw === "업셀" || typeRaw === "빌드업셀") ctype = "업셀";
      else if (typeRaw === "신규") ctype = "신규";
      else { ctype = "신규"; if (!kind) ip.push(`[분류] 분류가 '${typeRaw || "(빈칸)"}'이라 신규로 넣었습니다. 계약이 아닌 건인지 확인하세요.`); }
      if (typeRaw === ctype) typeRaw = "";
      if (!kind && (/용돈/.test(noteRaw) || !grades.length)) ip.push("[구분] 비고에 '용돈'이 있거나 등급이 비어 있습니다. 용돈 / 잔금 / 계약 미보고를 체크 박스로 구분해 주세요.");
    }
    ex.srcSheet = insp ? sheetName : ""; ex.typeRaw = typeRaw;
    const base = {
      line: r0 + r + 1, name, phone, date,
      dbSource, status, contractType: ctype, kind,
      grades, grade: grades.join(", "), amount: toNum(g("amount")), period: pp ? pp.period : t("period"), startDate: pp?.startDate || "", endDate: pp?.endDate || "", endFinal: pp?.endFinal || "", voucher: t("voucher"),
      upsellNote: String(g("upsellNote") ?? "").trim(), note,
      refund: rfAmt > 0, refundAmount: rfAmt, refundDate: rfAmt > 0 ? rfDate : "", refundGrade: rfAmt > 0 ? (grades[0] || "") : "", refundReason: t("refundReason"),
      owner: ownerCols.map(i => String(raw[r][i] ?? "").trim()).find(Boolean)?.replace(/\s+/g, " ") || "",
      issue: [String(g("issue") ?? "").trim(), ...ip].filter(Boolean).join(" | "),
      callCount: g("callCount") === "" ? null : toNum(g("callCount")), callTime: g("callTime") === "" ? null : toNum(g("callTime")),
      ...ex
    };
    rows.push(base);
    // 예전 양식: 같은 행에 업셀 날짜·금액이 있으면 '업셀' 행을 하나 더 만든다.
    const upAmt = toNum(g("upsellAmount"));
    if (col.upsellAmount !== undefined && upAmt) {
      rows.push({ ...base, contractType: "업셀", date: cellDate(g("upsellDate"), refYear), amount: upAmt, period: "", voucher: "", upsellNote: "", note: "", callCount: null, callTime: null });
    }
  }
  return { rows, insp };
}

function openImport() {
  const ownerSel = isAdmin()
    ? `<div><label>담당자 * (파일명으로 자동 입력)</label><input id="xowner" list="xownerlist" placeholder="예: 최세영" autocomplete="off">
        <datalist id="xownerlist">${[...users.map(u => u.name), ...pendings.map(p => p.name)].map(n => `<option value="${esc(n)}">`).join("")}</datalist></div>` : "";
  $("#modalRoot").innerHTML = `<div class="modal"><div class="box" style="max-width:1000px">
    <h2>엑셀에서 회원 가져오기</h2>
    <div class="bar">
      <div class="grow"><label>엑셀 파일 (.xlsx)</label><input type="file" id="xf" accept=".xlsx,.xls,.csv"></div>
      <div id="xsheetWrap" class="hidden"><label>시트</label><select id="xsheet"></select></div>
      ${ownerSel}
      <div><label>날짜가 비어 있는 행에 넣을 날짜</label><input type="date" id="xdef" value="${todayStr()}"></div>
    </div>
    <p class="muted" style="margin:0 0 8px">머리글(입금 날짜, 회원명, 전화번호, 계약 금액 등)은 전용시트 양식과 같아야 합니다. 같은 전화번호·날짜·분류·금액의 회원이 이미 있으면 '중복'으로 제외되고, 실시간/구디비와 DB 출처가 맞지 않는 행은 '오류'로 표시됩니다.</p>
    <div id="xhint" class="muted" style="margin-bottom:8px"></div>
    <div id="xprev"></div>
    <div class="err" id="xerr"></div>
    <div class="actions"><button type="button" class="btn ghost" id="xcancel">닫기</button><button type="button" class="btn" id="xgo" disabled>선택한 행 저장</button></div>
  </div></div>`;
  let wb = null, parsed = [], existing = new Map(), seq = 0;
  const ownerName = () => isAdmin() ? ($("#xowner").value || "").trim().replace(/\s+/g, " ") : me.name;
  const ownerUid = () => {
    if (!isAdmin()) return me.uid;
    const n = ownerName(); if (!n) return "";
    const u = users.find(x => nk(x.name) === nk(n));
    return u ? u.uid : PEND + n;
  };
  const updateHint = () => {
    if (!isAdmin()) return;
    const n = ownerName(), u = n && users.find(x => nk(x.name) === nk(n));
    $("#xhint").innerHTML = !n ? "" : u
      ? `→ 기존 사원 <b>${esc(u.name)}</b> (아이디 ${esc(u.loginId)})의 회원으로 저장됩니다.`
      : `→ 아직 계정이 없는 담당자입니다. <b>${esc(n)}</b> 이름으로 저장해 두고, 이후 '회원 이관'으로 옮기거나 같은 이름으로 계정을 만들 때 연결할 수 있습니다.`;
  };
  const guessOwner = fname => {
    const base = fname.replace(/\.[^.]+$/, "").trim();
    const hit = [...users.map(u => u.name), ...pendings.map(p => p.name)].filter(Boolean).sort((a, b) => b.length - a.length).find(n => nk(base).includes(nk(n)));
    return hit || base;
  };
  $("#xcancel").onclick = closeModal;
  const keyOf = (phone, name, date, type, amount) => `${digits(phone) || name}|${date}|${type || "신규"}|${amount || 0}`;

  async function ensureExisting(months) {
    const uid = ownerUid();
    await Promise.all([...months].filter(m => !existing.has(`${uid}|${m}`)).map(async m => {
      const s = await getDocs(query(collection(db, "contracts"), where("ownerUid", "==", uid), where("ym", "==", m)));
      existing.set(`${uid}|${m}`, new Set(s.docs.map(d => { const v = d.data(); return keyOf(v.phone, v.name, v.date, v.contractType, v.amount); })));
    }));
  }
  async function refreshPreview() {
    const my = ++seq, def = $("#xdef").value, uid = ownerUid();
    if (!parsed.length) return;
    $("#xerr").textContent = "";
    if (!uid) { $("#xerr").textContent = "담당자 이름을 입력하세요."; parsed.forEach(r => { r.st = "err"; r.msg = "담당자 없음"; r.use = false; }); drawPreview(); return; }
    parsed.forEach(r => r.finalDate = r.date || def);
    const months = new Set(parsed.map(r => (r.finalDate || "").slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)));
    try { await ensureExisting(months); } catch (e) { $("#xerr").textContent = "기존 데이터 확인 실패: " + (e.code || e.message); }
    if (my !== seq) return;
    const seen = new Set();
    parsed.forEach(r => {
      r.tip = "";
      if (!r.name) { r.st = "err"; r.msg = "회원명 없음"; return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.finalDate || "")) { r.st = "err"; r.msg = "날짜 없음"; return; }
      const k = keyOf(r.phone, r.name, r.finalDate, r.contractType, r.amount);
      if (existing.get(`${uid}|${r.finalDate.slice(0, 7)}`)?.has(k)) { r.st = "dup"; r.msg = "이미 등록됨"; return; }
      if (seen.has(k)) { r.st = "dup"; r.msg = "파일 내 중복"; return; }
      seen.add(k); r.st = "ok"; r.msg = r.date ? "" : "날짜 자동 입력";
    });
    parsed.forEach(r => { if (r.use === undefined || r.useAuto !== r.st) { r.use = r.st === "ok"; r.useAuto = r.st; } });
    drawPreview();
  }
  function drawPreview() {
    const n = parsed.filter(r => r.use && r.st !== "err").length;
    $("#xprev").innerHTML = `<div class="muted" style="margin-bottom:6px">총 ${parsed.length}행 · 신규 ${parsed.filter(r => r.st === "ok").length} · 중복 ${parsed.filter(r => r.st === "dup").length} · 오류 ${parsed.filter(r => r.st === "err").length}</div>
      <div class="tblwrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>저장</th><th>상태</th><th>입금 날짜</th><th>회원명</th><th>전화번호</th><th>DB</th><th>상태</th><th>분류</th><th>등급</th><th class="n">계약 금액</th><th>콜량</th><th>콜 시간</th></tr></thead><tbody>
      ${parsed.map((r, i) => `<tr class="${kindClass(r.kind)} ${r.amount < 0 ? "refund" : ""}"><td><input type="checkbox" data-i="${i}" style="width:auto" ${r.use ? "checked" : ""} ${r.st === "err" ? "disabled" : ""}></td>
        <td title="${esc(r.tip)}"><span class="tag ${r.st === "ok" ? "ok" : "off"}">${r.st === "ok" ? "신규" : r.st === "dup" ? "중복" : "오류"}</span> <span class="muted">${esc(r.msg)}</span></td>
        <td>${esc(r.finalDate)}</td><td>${esc(r.name)}</td><td>${esc(r.phone)}</td><td>${esc(r.dbSource)}</td><td>${esc(r.status)}</td><td>${esc(r.contractType)}</td><td>${esc(r.grade)}</td>
        <td class="n">${won(r.amount)}</td><td>${r.callCount ?? ""}</td><td>${r.callTime ?? ""}</td></tr>`).join("")}
      </tbody></table></div>`;
    $("#xgo").disabled = n === 0; $("#xgo").textContent = `선택한 ${n}건 저장`;
    $("#xprev").querySelectorAll("input[data-i]").forEach(cb => cb.onchange = () => { parsed[+cb.dataset.i].use = cb.checked; drawPreview(); });
  }
  function readSheet() {
    $("#xerr").textContent = ""; $("#xprev").innerHTML = ""; parsed = []; $("#xgo").disabled = true;
    const refYear = ($("#xdef").value || todayStr()).slice(0, 4);
    const r = parseSheet(wb, $("#xsheet").value, refYear);
    if (r.error) { $("#xerr").textContent = r.error; return; }
    if (!r.rows.length) { $("#xerr").textContent = "가져올 회원 행이 없습니다."; return; }
    if (r.insp && new Set(r.rows.map(x => nk(x.owner)).filter(Boolean)).size > 1) { $("#xerr").textContent = "담당자가 여러 명인 검수시트입니다. 관리자의 '통합 시트 가져오기'로 가져오세요."; return; }
    parsed = r.rows; refreshPreview();
  }
  $("#xf").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      await loadXlsxLib();
      if (isAdmin()) { $("#xowner").value = guessOwner(f.name); updateHint(); }
      wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true, cellStyles: true });
      $("#xsheet").innerHTML = wb.SheetNames.map(n => `<option>${esc(n)}</option>`).join("");
      const best = wb.SheetNames.find(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "" }).slice(0, 15).some(r => r.some(c => normH(c) === "회원명")));
      if (best) $("#xsheet").value = best;
      $("#xsheetWrap").classList.toggle("hidden", wb.SheetNames.length < 2);
      readSheet();
    } catch (er) { console.error(er); $("#xerr").textContent = "파일을 읽지 못했습니다: " + er.message; }
  };
  $("#xsheet").onchange = readSheet;
  $("#xdef").onchange = () => { parsed.forEach(r => { r.use = undefined; }); refreshPreview(); };
  if (isAdmin()) { $("#xowner").oninput = updateHint; $("#xowner").onchange = () => { updateHint(); parsed.forEach(r => { r.use = undefined; }); refreshPreview(); }; }

  $("#xgo").onclick = async () => {
    const uid = ownerUid(), todo = parsed.filter(r => r.use && r.st !== "err");
    if (!todo.length) return;
    $("#xgo").disabled = true; $("#xerr").textContent = "";
    try {
      const ops = [];
      if (uid.startsWith(PEND)) { const nm = uid.slice(PEND.length); ops.push(b => b.set(doc(db, "pending", pendId(nm)), { name: nm, createdAt: serverTimestamp() }, { merge: true })); }
      todo.forEach(r => {
        const data = {
          ownerUid: uid, ownerTier: tierOfUid(uid), date: r.finalDate, ym: r.finalDate.slice(0, 7), name: r.name, phone: r.phone, phoneKey: digits(r.phone),
          dbSource: r.dbSource, status: r.status, contractType: r.contractType, grades: r.grades, grade: r.grade,
          amount: r.amount, refund: !!r.refund, refundAmount: r.refundAmount || 0, refundDate: r.refundDate || "", refundGrade: r.refundGrade || "", refundReason: r.refundReason || "", ...issueFields(r.issue), ...extraOf(r), period: r.period, startDate: r.startDate, endDate: r.endDate, endFinal: r.endFinal, voucher: r.voucher, upsellNote: r.upsellNote, note: r.note,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        };
        ops.push(b => b.set(doc(collection(db, "contracts")), data));
      });
      // 일별 콜량/콜 시간 (날짜별로 마지막 값 사용)
      const dmap = new Map();
      todo.forEach(r => { if (r.callCount !== null || r.callTime !== null) { const o = dmap.get(r.finalDate) || {}; if (r.callCount !== null) o.callCount = r.callCount; if (r.callTime !== null) o.callTime = r.callTime; dmap.set(r.finalDate, o); } });
      dmap.forEach((o, date) => ops.push(b => b.set(doc(db, "daily", `${uid}_${date}`), { ownerUid: uid, date, ym: date.slice(0, 7), ...o, updatedAt: serverTimestamp() }, { merge: true })));
      await commitOps(ops);
      closeModal(); toast(`${todo.length}건을 저장했습니다.`);
      const first = todo.map(r => r.finalDate).sort()[0];
      if (ym) ym = first.slice(0, 7); if (isAdmin()) { filterUid = uid; await loadUsers(); }
      await loadMonth(); render();
    } catch (er) { console.error(er); $("#xerr").textContent = "저장 실패: " + (er.code || er.message); $("#xgo").disabled = false; }
  };
}
