// 撤退ラインの状態を扱う純粋な関数。保存は storage.js、表示は app.js が行う。
// 状態は書き換えず、変更のたびに新しいオブジェクトを返す。

import { INPUT_RANGE, missProbability } from "./calc.js";

/** 1 タップで記録する金額 */
export const TAP_YEN = 1000;
/** この割合から注意を出す */
export const WARN_RATIO = 0.8;
/** 記録できるタップ数の上限（壊れたデータや連打で保存領域を使い切らないため） */
export const MAX_TAPS = 10_000;
/** これより前に始めた記録は「前回の記録」として表示する */
export const STALE_AFTER_MS = 12 * 60 * 60 * 1000;
/** 貸玉の単価（円）の選択肢 */
export const LEND_YEN_OPTIONS = [4, 2, 1, 0.5];

/**
 * 打っている間の段階。
 * cash：現金で打っている／hit：当たり中／afterHit：当たりが終わって出玉を入れる／
 * balls：持ち玉で遊び中／ballsGone：持ち玉がなくなった
 */
export const PHASES = ["cash", "hit", "afterHit", "balls", "ballsGone"];

/**
 * @typedef {object} Hit
 * @property {number} at           当たりを記録した時刻（ミリ秒）
 * @property {number} investedYen  当たるまでに使った額
 *
 * @typedef {object} Session
 * @property {number} version
 * @property {number} limitYen
 * @property {number|null} denominator      大当たり確率の分母（分からなければ null）
 * @property {number|null} ratePer1000Yen   1000円あたりの回転数（分からなければ null）
 * @property {number} startedAt              開始時刻（ミリ秒）
 * @property {number[]} taps                 タップした時刻（ミリ秒）。振り返りで使う
 * @property {Hit|null} hit                  最初の当たり。まだなら null
 * @property {number} hitCount               当たりの回数
 * @property {string} phase                  PHASES のどれか
 * @property {number|null} balls             最後に入れた持ち玉（発）
 * @property {number|null} lendYen           貸玉の単価（円）
 */

export function createSession({ limitYen, denominator = null, ratePer1000Yen = null, now }) {
  return {
    version: 1,
    limitYen,
    denominator,
    ratePer1000Yen,
    startedAt: now,
    taps: [],
    hit: null,
    hitCount: 0,
    phase: "cash",
    balls: null,
    lendYen: null,
  };
}

export function addTap(session, now) {
  if (session.phase !== "cash" || session.taps.length >= MAX_TAPS) return session;
  return { ...session, taps: [...session.taps, now] };
}

export function undoTap(session) {
  if (session.phase !== "cash") return session;
  const next = { ...session, taps: session.taps.slice(0, -1) };
  // 当たりの後に押し間違いを取り消して当たり時の額を下回ったら、当たり時の額もそろえる
  if (next.hit !== null && next.hit.investedYen > investedYen(next)) {
    next.hit = { ...next.hit, investedYen: investedYen(next) };
  }
  return next;
}

export function investedYen(session) {
  return session.taps.length * TAP_YEN;
}

// ---- 当たりと持ち玉 ----------------------------------------------------------

/** 当たりを記録する（現金・持ち玉で打っているときだけ）。最初の当たりは残し、回数を数える */
export function markHit(session, now) {
  if (session.phase !== "cash" && session.phase !== "balls") return session;
  return {
    ...session,
    hit: session.hit ?? { at: now, investedYen: investedYen(session) },
    hitCount: session.hitCount + 1,
    phase: "hit",
  };
}

/** 当たりの押し間違いを取り消す。最初の当たりなら当たりなしに、2 回目以降なら持ち玉に戻す */
export function undoHit(session) {
  if (session.phase !== "hit") return session;
  if (session.hitCount <= 1) return { ...session, hit: null, hitCount: 0, phase: "cash", balls: null };
  return { ...session, hitCount: session.hitCount - 1, phase: "balls" };
}

export function endHit(session) {
  return session.phase === "hit" ? { ...session, phase: "afterHit" } : session;
}

/** 出玉と貸玉の単価を入れる（当たりが終わった後） */
export function setBalls(session, balls, lendYen) {
  return session.phase === "afterHit" ? { ...session, balls, lendYen } : session;
}

export function continueWithBalls(session) {
  return session.phase === "afterHit" && session.balls !== null ? { ...session, phase: "balls" } : session;
}

export function ballsGone(session) {
  return session.phase === "balls" ? { ...session, phase: "ballsGone" } : session;
}

export function continueWithCash(session) {
  return session.phase === "ballsGone" ? { ...session, phase: "cash" } : session;
}

/** 上限内で当たったか */
export function hitWithinLimit(session) {
  return session.hit !== null && session.hit.investedYen <= session.limitYen;
}

/**
 * 持ち玉で当たる確率と回せる回転数。持ち玉の価値（出玉 × 貸玉単価）を予算とみなして計算する。
 * 確率・回転数・出玉・貸玉のどれかが分からなければ null。
 */
export function ballsOutlook(session) {
  const { denominator, ratePer1000Yen, balls, lendYen } = session;
  if (denominator === null || ratePer1000Yen === null || balls === null || lendYen === null) return null;
  const miss = missProbability({ budgetYen: balls * lendYen, ratePer1000Yen, denominator });
  return { spins: miss.spins, hitProbability: 1 - miss.probability };
}

// ---- 上限 -------------------------------------------------------------------

/**
 * 上限に対する今の状態。
 * @returns {{ level: "ok"|"warn"|"over", ratio: number, remainingYen: number, overYen: number }}
 */
export function limitStatus(session) {
  const invested = investedYen(session);
  const ratio = invested / session.limitYen;
  const level = ratio >= 1 ? "over" : ratio >= WARN_RATIO ? "warn" : "ok";
  return {
    level,
    ratio,
    remainingYen: Math.max(session.limitYen - invested, 0),
    overYen: Math.max(invested - session.limitYen, 0),
  };
}

/**
 * 上限までに当たる人の割合（0〜1）。「10人中8人は、ここまでに当たっています」に使う。
 * 確率・回転数が分からなければ null。
 */
export function hitShareWithinLimit(session) {
  if (session.denominator === null || session.ratePer1000Yen === null) return null;
  const miss = missProbability({
    budgetYen: session.limitYen,
    ratePer1000Yen: session.ratePer1000Yen,
    denominator: session.denominator,
  });
  return 1 - miss.probability;
}

export function isStale(session, now) {
  return now - session.startedAt >= STALE_AFTER_MS;
}

/** 締めた記録（振り返り用）。タップ時刻の一覧は持たず、合計だけ残す */
export function toHistoryEntry(session, now, payoutYen = null) {
  return {
    startedAt: session.startedAt,
    endedAt: now,
    limitYen: session.limitYen,
    investedYen: investedYen(session),
    hitInvestedYen: session.hit?.investedYen ?? null,
    hitCount: session.hitCount,
    payoutYen,
  };
}

// ---- 保存データの検証 ----------------------------------------------------
// localStorage の中身は利用者や拡張機能が書き換えられるので、形と範囲を確かめてから使う。

const isTime = (v) => Number.isSafeInteger(v) && v > 0;
const isYen = (v) => Number.isSafeInteger(v) && v >= 0;
const inRange = (v, { min, max }) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const nullOrInRange = (v, range) => v === null || inRange(v, range);
/** 出玉・交換額のように整数で入れてもらう値 */
const isIntIn = (v, range) => Number.isSafeInteger(v) && inRange(v, range);
const optional = (v) => (v === undefined ? null : v);

/** 当たりの記録。項目が無い（当たり機能を入れる前の）データは「当たりなし」として扱う */
function reviveHit(hit, invested) {
  if (hit === undefined || hit === null) return { ok: true, value: null };
  const ok = typeof hit === "object" && isTime(hit.at) && isYen(hit.investedYen) && hit.investedYen <= invested;
  return ok ? { ok, value: { at: hit.at, investedYen: hit.investedYen } } : { ok: false };
}

/** 保存されていた値が正しい Session なら作り直して返す。おかしければ null */
export function reviveSession(data) {
  if (!data || typeof data !== "object" || data.version !== 1) return null;
  const { limitYen, denominator, ratePer1000Yen, startedAt, taps } = data;
  const valid =
    inRange(limitYen, INPUT_RANGE.limit) &&
    nullOrInRange(denominator, INPUT_RANGE.denominator) &&
    nullOrInRange(ratePer1000Yen, INPUT_RANGE.rate) &&
    // 確率と回転数は両方そろっているか、両方ないか
    (denominator === null) === (ratePer1000Yen === null) &&
    isTime(startedAt) &&
    Array.isArray(taps) &&
    taps.length <= MAX_TAPS &&
    taps.every(isTime);
  if (!valid) return null;
  const hit = reviveHit(data.hit, taps.length * TAP_YEN);
  if (!hit.ok) return null;

  // 段階・回数・持ち玉は後から足した項目。無ければ当たりの有無から決める
  const hitCount = data.hitCount === undefined ? (hit.value ? 1 : 0) : data.hitCount;
  const phase = data.phase === undefined ? (hit.value ? "hit" : "cash") : data.phase;
  const balls = optional(data.balls);
  const lendYen = optional(data.lendYen);
  const consistent =
    Number.isSafeInteger(hitCount) &&
    hitCount >= 0 &&
    hitCount <= MAX_TAPS &&
    (hitCount === 0) === (hit.value === null) &&
    PHASES.includes(phase) &&
    (phase === "cash" || hit.value !== null) &&
    (balls === null || isIntIn(balls, INPUT_RANGE.balls)) &&
    (lendYen === null || LEND_YEN_OPTIONS.includes(lendYen)) &&
    (phase !== "balls" || balls !== null);
  if (!consistent) return null;

  return { version: 1, limitYen, denominator, ratePer1000Yen, startedAt, taps: [...taps], hit: hit.value, hitCount, phase, balls, lendYen };
}

/** 保存されていた履歴のうち、正しい行だけを返す */
export function reviveHistory(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (e) =>
        e &&
        typeof e === "object" &&
        isTime(e.startedAt) &&
        isTime(e.endedAt) &&
        inRange(e.limitYen, INPUT_RANGE.limit) &&
        isYen(e.investedYen) &&
        (optional(e.hitInvestedYen) === null || isYen(e.hitInvestedYen)) &&
        (e.hitCount === undefined || isYen(e.hitCount)) &&
        (optional(e.payoutYen) === null || isIntIn(e.payoutYen, INPUT_RANGE.payout)),
    )
    .map((e) => ({
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      limitYen: e.limitYen,
      investedYen: e.investedYen,
      hitInvestedYen: optional(e.hitInvestedYen),
      hitCount: e.hitCount ?? (optional(e.hitInvestedYen) === null ? 0 : 1),
      payoutYen: optional(e.payoutYen),
    }));
}
