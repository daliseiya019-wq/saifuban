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
 */

export function createSession({ limitYen, denominator = null, ratePer1000Yen = null, now }) {
  return { version: 1, limitYen, denominator, ratePer1000Yen, startedAt: now, taps: [], hit: null };
}

export function addTap(session, now) {
  if (session.taps.length >= MAX_TAPS) return session;
  return { ...session, taps: [...session.taps, now] };
}

export function undoTap(session) {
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

/** 当たりを記録する。2 回目以降は最初の当たりを残す */
export function markHit(session, now) {
  if (session.hit !== null) return session;
  return { ...session, hit: { at: now, investedYen: investedYen(session) } };
}

/** 当たりの記録を取り消す（押し間違い用） */
export function clearHit(session) {
  return { ...session, hit: null };
}

/** 上限内で当たったか */
export function hitWithinLimit(session) {
  return session.hit !== null && session.hit.investedYen <= session.limitYen;
}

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
export function toHistoryEntry(session, now) {
  return {
    startedAt: session.startedAt,
    endedAt: now,
    limitYen: session.limitYen,
    investedYen: investedYen(session),
    hitInvestedYen: session.hit?.investedYen ?? null,
  };
}

// ---- 保存データの検証 ----------------------------------------------------
// localStorage の中身は利用者や拡張機能が書き換えられるので、形と範囲を確かめてから使う。

const isTime = (v) => Number.isSafeInteger(v) && v > 0;
const isYen = (v) => Number.isSafeInteger(v) && v >= 0;
const inRange = (v, { min, max }) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const nullOrInRange = (v, range) => v === null || inRange(v, range);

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
  return { version: 1, limitYen, denominator, ratePer1000Yen, startedAt, taps: [...taps], hit: hit.value };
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
        (e.hitInvestedYen === undefined || e.hitInvestedYen === null || isYen(e.hitInvestedYen)),
    )
    .map(({ startedAt, endedAt, limitYen, investedYen, hitInvestedYen }) => ({
      startedAt,
      endedAt,
      limitYen,
      investedYen,
      hitInvestedYen: hitInvestedYen ?? null,
    }));
}
