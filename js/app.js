// 画面のつなぎ込み。計算は calc.js、状態は session.js、保存は storage.js に任せる。
// 画面に文字を入れるときは必ず textContent を使う（innerHTML は使わない）。
// 文言は「相棒」が話しかける友だち口調にそろえる。打っている最中に読むので、短く言い切る。

import { budgetForHitChance, budgetTable, missProbability, validateField, validateSetup } from "./calc.js";
import {
  addTap,
  ballsGone,
  ballsOutlook,
  continueWithBalls,
  continueWithCash,
  createSession,
  endHit,
  hitShareWithinLimit,
  hitWithinLimit,
  investedYen,
  isStale,
  limitStatus,
  markHit,
  setBalls,
  toHistoryEntry,
  undoHit,
  undoTap,
} from "./session.js";
import { clearAll, finishSession, isStorageAvailable, loadSession, saveSession } from "./storage.js";

const $ = (id) => document.getElementById(id);

const yenFormat = new Intl.NumberFormat("ja-JP");
const formatYen = (yen) => `${yenFormat.format(yen)}円`;
const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/** 確率を % で。極端な値は「未満」「超」で丸めて、0% や 100% と誤解されないようにする */
function formatPercent(p) {
  if (p < 0.001) return "0.1%未満";
  if (p > 0.999) return "99.9%超";
  return `${(p * 100).toFixed(1)}%`;
}

const SETUP_FIELDS = ["limit", "denominator", "rate"];

/** 今の記録。null なら始める前 */
let session = null;
let storageOk = true;
/** 締める入力欄を開いているか（保存はしない。開き直せば済むため） */
let finishing = false;
/** 出玉の入力中に選んだ貸玉の単価。「持ち玉で続ける」を押すまで記録には入れない */
let lendDraft = null;

// ---- 保存 -------------------------------------------------------------------

function persist() {
  if (!storageOk || session === null) return;
  if (!saveSession(session)) showStorageWarning();
}

function showStorageWarning() {
  storageOk = false;
  $("storage-warning").hidden = false;
}

// ---- 始める前：上限を決める --------------------------------------------------

function readSetupInputs() {
  return Object.fromEntries(SETUP_FIELDS.map((f) => [f, $(f).value]));
}

function showFieldError(field, message) {
  const box = $(`${field}-error`);
  box.textContent = message ?? "";
  box.hidden = !message;
  $(field).setAttribute("aria-invalid", message ? "true" : "false");
}

/** 「約5回に1回は…消えるってこと」。失う側の言い方にそろえる */
function missPhrase(p, limitYen) {
  const lost = `${formatYen(limitYen)}が丸ごと消えるってこと`;
  if (p >= 0.95) return `ほとんどの場合、${lost}。`;
  if (p >= 0.5) return `約${Math.round(p * 10)}割の確率で、${lost}。`;
  if (p < 0.01) return `100回に1回もないけど、それでも${formatYen(limitYen)}が丸ごと消えることはあるよ。`;
  return `約${Math.round(1 / p)}回に1回は、${lost}。`;
}

/** 上限・確率・回転数がそろっていれば、その場で「当たらない確率」を出す */
function renderPreview() {
  const { values, errors } = validateSetup(readSetupInputs());
  const ready = Object.keys(errors).length === 0 && values.denominator !== null;
  $("preview").hidden = !ready;
  if (!ready) return;

  const { limit, denominator, rate } = values;
  const condition = { ratePer1000Yen: rate, denominator };
  const miss = missProbability({ budgetYen: limit, ...condition });
  $("preview-lead").textContent = `${formatYen(limit)}で一度も当たらない確率は`;
  $("preview-percent").textContent = formatPercent(miss.probability);
  $("preview-phrase").textContent = missPhrase(miss.probability, limit);

  const median = budgetForHitChance({ target: 0.5, ...condition });
  const p90 = budgetForHitChance({ target: 0.9, ...condition });
  $("preview-median").textContent = `半分の人は約${formatYen(median)}までに当たる。9割の人なら約${formatYen(p90)}。`;

  $("table-condition").textContent = `1/${denominator}・1000円で${rate}回転のとき`;
  const rows = budgetTable({ budgetYen: limit, ...condition }).map((row) => {
    const tr = document.createElement("tr");
    if (row.isInput) tr.className = "is-input";
    for (const text of [formatYen(row.budgetYen), formatPercent(row.missProbability), formatPercent(1 - row.missProbability)]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  });
  $("budget-rows").replaceChildren(...rows);
}

/** 入力欄の値と同じ金額・確率のボタンを押された状態にする */
function syncChips() {
  for (const chip of $("setup-form").querySelectorAll(".chip")) {
    const value = $(chip.dataset.target).value.trim();
    chip.setAttribute("aria-pressed", String(chip.dataset.value === value));
  }
}

function onChipClick(event) {
  const chip = event.target.closest(".chip");
  if (!chip) return;
  $(chip.dataset.target).value = chip.dataset.value;
  showFieldError(chip.dataset.target, null);
  syncChips();
  renderPreview();
}

function onSetupInput(event) {
  // 打ち直している最中はエラーを消して、結果だけ追いかける（エラーは「始める」を押したときに出す）
  if (SETUP_FIELDS.includes(event.target.id)) showFieldError(event.target.id, null);
  syncChips();
  renderPreview();
}

function onSetupSubmit(event) {
  event.preventDefault();
  const { values, errors } = validateSetup(readSetupInputs());
  for (const field of SETUP_FIELDS) showFieldError(field, errors[field]);
  const first = SETUP_FIELDS.find((f) => errors[f]);
  if (first) {
    $(first).focus();
    return;
  }
  session = createSession({
    limitYen: values.limit,
    denominator: values.denominator,
    ratePer1000Yen: values.rate,
    now: Date.now(),
  });
  $("finish-note").hidden = true;
  persist();
  render();
  $("play-screen").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---- 打っている間：相棒のセリフ ---------------------------------------------

/** 今の段階と上限から、相棒の表情（色）を決める */
function moodOf(current, status) {
  switch (current.phase) {
    case "hit":
    case "afterHit":
      return "happy";
    case "ballsGone":
      return "stop";
    case "balls":
      return "calm";
    default:
      if (status.level === "over") return "stop";
      if (status.level === "warn") return "warn";
      return "calm";
  }
}

/** 当たり中のセリフ。最初の当たりは「ここまでで当たれば基本勝てる」、2 回目以降は回数だけ */
function hitLines(current) {
  const next = { text: "終わったら、下のボタンで教えてね。" };
  if (current.hitCount > 1) return [{ text: `当たり${current.hitCount}回目！`, strong: true }, next];
  // 1回目のタップ前に当たったときに「0円で当たり」と出さない
  const when = current.hit.investedYen === 0 ? "最初の1,000円で" : `${formatYen(current.hit.investedYen)}で`;
  const lines = hitWithinLimit(current)
    ? [{ text: `${when}当たり！`, strong: true }, { text: "ここまでで当たれば基本勝てるよ。" }]
    : [{ text: `${when}当たり。` }, { text: "上限を超えてからの当たりだね。" }];
  return [...lines, next];
}

/** 上限に届いて当たっていないときの「やめとけ」 */
function stopLines(current) {
  const invested = formatYen(investedYen(current));
  const lines = [{ text: `${invested}使って、当たらず。` }];
  const share = hitShareWithinLimit(current);
  const outOf10 = share === null ? 0 : Math.round(share * 10);
  if (outOf10 >= 10) lines.push({ text: "ほとんどの人は、ここまでに当たってる。" });
  else if (outOf10 >= 1) lines.push({ text: `10人中${outOf10}人は、ここまでに当たってる。` });
  lines.push({ text: "今日は向いてない日。やめとこう。", strong: true });
  lines.push({ text: `ここで帰れば、負けは${invested}で止まるよ。` });
  return lines;
}

/** 「今帰れば、負けは○円で止まるよ」。まだ 1 回もタップしていなければ金額は出さない */
function leaveNowLine(current) {
  const invested = investedYen(current);
  return { text: invested === 0 ? "今帰れば、ここで止められるよ。" : `今帰れば、負けは${formatYen(invested)}で止まるよ。` };
}

/** 現金で打っているときのセリフ（当たりの後に現金へ戻った場合も含む） */
function cashLines(current, status) {
  const invested = formatYen(investedYen(current));
  const remaining = formatYen(status.remainingYen);
  const keepLimit = { text: "ここまでに当たらなかったら、今日はおしまいにしよう。", strong: true };

  if (current.hit === null) {
    if (status.level === "over") return stopLines(current);
    if (status.level === "warn") return [{ text: `${invested}使ったね。あと${remaining}で今日の上限だよ。` }, keepLimit];
    if (current.taps.length === 0) {
      return [{ text: `準備OK。今日の上限は${formatYen(current.limitYen)}。` }, { text: "1000円使ったら、下のボタンを押してね。" }];
    }
    return [{ text: `${invested}使ったね。上限まであと${remaining}だよ。` }];
  }
  // 持ち玉を飲まれて、それでも現金で続けている
  if (status.level === "over") {
    return [{ text: `上限の${formatYen(current.limitYen)}に達したよ。` }, { text: "現金はここまで。", strong: true }, leaveNowLine(current)];
  }
  const lines = [{ text: `当たり${current.hitCount}回。今は現金で打ってるよ。` }, { text: `上限まであと${remaining}だよ。` }];
  return status.level === "warn" ? [...lines, keepLimit] : lines;
}

/** 持ち玉で遊んでいるときのセリフ */
function ballsLines(current) {
  const lines = [{ text: `持ち玉${yenFormat.format(current.balls)}発で打ってるよ。` }];
  const outlook = ballsOutlook(current);
  if (outlook !== null) lines.push({ text: `この玉で当たる確率は約${formatPercent(outlook.hitProbability)}。` });
  lines.push({ text: "玉がなくなったら、下のボタンで教えてね。" });
  return lines;
}

/** 持ち玉がなくなったときの「やめどき」。強めに止める */
function ballsGoneLines(current) {
  return [
    { text: "持ち玉、なくなったね。" },
    { text: "当たった分を飲まれたら、そこがやめどき。", strong: true },
    leaveNowLine(current),
  ];
}

/** 相棒のセリフ一覧。{ text, strong } の配列で、1 つが吹き出し 1 つになる */
function talkLines(current, status, now) {
  const lines = [];
  if (isStale(current, now)) {
    lines.push({
      text: `${dateTimeFormat.format(current.startedAt)}に始めた記録が残ってるよ。今日の分なら、いったん締めてから始めよう。`,
    });
  }
  if (finishing) {
    return [...lines, { text: "今日を締めるよ。" }, { text: "交換した金額がわかれば入れてね。収支を出すよ。空欄でも締められるよ。" }];
  }
  switch (current.phase) {
    case "hit":
      return [...lines, ...hitLines(current)];
    case "afterHit":
      return [...lines, { text: "おつかれ。何発出た？", strong: true }, { text: "持ち玉で続けるか、流して帰るか決めよう。" }];
    case "balls":
      return [...lines, ...ballsLines(current)];
    case "ballsGone":
      return [...lines, ...ballsGoneLines(current)];
    default:
      return [...lines, ...cashLines(current, status)];
  }
}

function renderTalk(lines) {
  const bubbles = lines.map(({ text, strong }) => {
    const p = document.createElement("p");
    p.className = strong ? "bubble strong" : "bubble";
    p.textContent = text;
    return p;
  });
  $("talk").replaceChildren(...bubbles);
}

// ---- 当たりが終わった後：出玉と持ち玉で当たる確率 -------------------------

/** 「約7割は、1,500発がまるごと飲まれる」。失う側の言い方にそろえる */
function ballsMissPhrase(p, balls) {
  const lost = `${yenFormat.format(balls)}発がまるごと飲まれる`;
  if (p >= 0.95) return `ほとんどの場合、${lost}。`;
  if (p >= 0.5) return `約${Math.round(p * 10)}割は、${lost}。`;
  if (p < 0.01) return `100回に1回もないけど、それでも${lost}ことはあるよ。`;
  return `約${Math.round(1 / p)}回に1回は、${lost}。`;
}

function syncLendChips() {
  for (const chip of $("balls-form").querySelectorAll(".lend-chip")) {
    chip.setAttribute("aria-pressed", String(Number(chip.dataset.lend) === lendDraft));
  }
}

function showLendError(message) {
  $("lend-error").textContent = message ?? "";
  $("lend-error").hidden = !message;
}

/** 出玉と貸玉がそろっていれば、持ち玉で回せる回転数と当たる確率を出す */
function renderOutlook() {
  const balls = validateField("balls", $("balls").value).value ?? null;
  const box = $("balls-outlook");
  box.hidden = balls === null || lendDraft === null;
  if (box.hidden) return;

  const outlook = ballsOutlook({ ...session, balls, lendYen: lendDraft });
  if (outlook === null) {
    $("outlook-lead").textContent = `${yenFormat.format(balls)}発は、貸玉にすると約${formatYen(Math.floor(balls * lendDraft))}ぶん。`;
    $("outlook-percent").textContent = "";
    $("outlook-phrase").textContent = "確率と回転数を入れてないから、当たる確率は出せないよ。";
    $("outlook-phrase").classList.remove("is-loss");
    return;
  }
  $("outlook-lead").textContent = `${yenFormat.format(balls)}発で回せるのは約${yenFormat.format(outlook.spins)}回転。持ち玉で当たる確率は`;
  $("outlook-percent").textContent = formatPercent(outlook.hitProbability);
  $("outlook-phrase").textContent = ballsMissPhrase(1 - outlook.hitProbability, balls);
  $("outlook-phrase").classList.add("is-loss");
}

/** 出玉の入力欄を空にして開く。貸玉は前に選んだものを残す（同じ台で打っているはずなので） */
function resetBallsForm() {
  $("balls").value = "";
  showFieldError("balls", null);
  showLendError(null);
  lendDraft = session.lendYen;
  syncLendChips();
  renderOutlook();
}

function onLendClick(event) {
  const chip = event.target.closest(".lend-chip");
  if (!chip) return;
  lendDraft = Number(chip.dataset.lend);
  showLendError(null);
  syncLendChips();
  renderOutlook();
}

function onBallsInput() {
  showFieldError("balls", null);
  renderOutlook();
}

function onBallsSubmit(event) {
  event.preventDefault();
  const balls = validateField("balls", $("balls").value);
  showFieldError("balls", balls.error);
  showLendError(lendDraft === null ? "何円パチか選んでね" : null);
  if (balls.error) {
    $("balls").focus();
    return;
  }
  if (lendDraft === null) {
    $("balls-form").querySelector(".lend-chip").focus();
    return;
  }
  update((s) => continueWithBalls(setBalls(s, balls.value, lendDraft)));
}

// ---- 画面の切り替えと描画 ---------------------------------------------------

function setMood(mood) {
  $("buddy").dataset.mood = mood;
  $("talk").dataset.mood = mood;
  document.querySelector(".meter-block").dataset.mood = mood;
}

function render() {
  const playing = session !== null;
  $("setup-screen").hidden = playing;
  $("play-screen").hidden = !playing;
  if (!playing) {
    finishing = false;
    setMood("calm");
    return;
  }

  const { phase } = session;
  const status = limitStatus(session);
  setMood(moodOf(session, status));
  renderTalk(talkLines(session, status, Date.now()));

  $("stop-image").hidden = !(phase === "ballsGone" || (phase === "cash" && status.level === "over"));
  $("meter-bar").style.width = `${Math.min(status.ratio, 1) * 100}%`;
  $("invested").textContent = formatYen(investedYen(session));
  $("limit-yen").textContent = formatYen(session.limitYen);

  // 段階ごとに、出す入力欄とボタンを切り替える
  $("finish-form").hidden = !finishing;
  $("balls-form").hidden = finishing || phase !== "afterHit";
  $("controls").hidden = finishing || phase === "afterHit";
  for (const el of $("controls").querySelectorAll("[data-phase]")) {
    el.hidden = !el.dataset.phase.split(" ").includes(phase);
  }
  $("hit").textContent = phase === "balls" ? "もう1回当たった" : "当たった！";
  $("undo").disabled = session.taps.length === 0;
}

/** 押したボタンが消えたときは、読み上げとキーボード操作の位置を見失わないよう画面の先頭へ移す */
function keepFocus() {
  const active = document.activeElement;
  if (!active || active === document.body || active.closest("[hidden]")) {
    $("play-screen").focus({ preventScroll: true });
  }
}

// ---- 打っている間の操作 -----------------------------------------------------

/** 状態を変えて、保存して、描き直す */
function update(change) {
  session = change(session);
  persist();
  render();
  keepFocus();
}

function onEndHit() {
  update(endHit);
  resetBallsForm();
  $("balls").focus();
}

function openFinish() {
  finishing = true;
  $("payout").value = "";
  showFieldError("payout", null);
  render();
  $("payout").focus();
}

function closeFinish() {
  finishing = false;
  render();
  keepFocus();
}

/** 締めたときの一言。交換した金額があれば収支を出す */
function finishMessage(invested, payout) {
  if (payout === null) return `おつかれさま。今日は${formatYen(invested)}で締めたよ。`;
  const diff = payout - invested;
  const result = diff > 0 ? `＋${formatYen(diff)}！` : diff < 0 ? `−${formatYen(-diff)}。` : "±0円。";
  return `おつかれさま。投資${formatYen(invested)}、交換${formatYen(payout)}で${result}`;
}

function onFinishSubmit(event) {
  event.preventDefault();
  // 交換した金額は任意。空欄なら収支は出さずに締める
  const raw = $("payout").value.trim();
  let payout = null;
  if (raw !== "") {
    const result = validateField("payout", raw);
    if (result.error) {
      showFieldError("payout", result.error);
      $("payout").focus();
      return;
    }
    payout = result.value;
  }
  const invested = investedYen(session);
  if (storageOk && !finishSession(toHistoryEntry(session, Date.now(), payout))) showStorageWarning();
  session = null;
  const note = $("finish-note");
  note.textContent = finishMessage(invested, payout);
  note.hidden = false;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function onClearAll() {
  if (!window.confirm("この端末に保存した記録（記録中のものと過去の分）をすべて消すよ。元に戻せないけど、いい？")) return;
  if (storageOk && !clearAll()) showStorageWarning();
  session = null;
  $("finish-note").hidden = true;
  render();
}

// ---- 起動 -------------------------------------------------------------------

function init() {
  if (!isStorageAvailable()) showStorageWarning();
  session = storageOk ? loadSession() : null;
  if (session?.phase === "afterHit") resetBallsForm();

  const form = $("setup-form");
  form.addEventListener("submit", onSetupSubmit);
  form.addEventListener("input", onSetupInput);
  form.addEventListener("click", onChipClick);

  $("tap").addEventListener("click", () => update((s) => addTap(s, Date.now())));
  $("undo").addEventListener("click", () => update(undoTap));
  $("hit").addEventListener("click", () => update((s) => markHit(s, Date.now())));
  $("undo-hit").addEventListener("click", () => update(undoHit));
  $("end-hit").addEventListener("click", onEndHit);
  $("balls-gone").addEventListener("click", () => update(ballsGone));
  $("continue-cash").addEventListener("click", () => update(continueWithCash));
  for (const id of ["finish", "cash-out", "cash-out-balls", "stop-now"]) $(id).addEventListener("click", openFinish);

  const ballsForm = $("balls-form");
  ballsForm.addEventListener("submit", onBallsSubmit);
  ballsForm.addEventListener("click", onLendClick);
  $("balls").addEventListener("input", onBallsInput);

  const finishForm = $("finish-form");
  finishForm.addEventListener("submit", onFinishSubmit);
  $("finish-cancel").addEventListener("click", closeFinish);
  $("payout").addEventListener("input", () => showFieldError("payout", null));

  $("clear-all").addEventListener("click", onClearAll);

  syncChips();
  render();
}

init();
