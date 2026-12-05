// ブラウザで開くテスト。Node.js がない環境でも動くよう、最小限の仕組みだけで書く。
// 結果は画面と window.testResults（自動確認用）に出す。

import {
  budgetForHitChance,
  budgetTable,
  missProbability,
  parseNumber,
  spinsFor,
  validateField,
  validateSetup,
} from "../js/calc.js";
import {
  MAX_TAPS,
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
  reviveHistory,
  reviveSession,
  setBalls,
  toHistoryEntry,
  undoHit,
  undoTap,
} from "../js/session.js";

const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, message: e.message });
  }
}

function assertEqual(actual, expected, label = "") {
  if (!Object.is(actual, expected)) {
    throw new Error(`${label} 期待値 ${JSON.stringify(expected)}、実際 ${JSON.stringify(actual)}`);
  }
}

function assertClose(actual, expected, tolerance, label = "") {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${label} 期待値 ${expected}±${tolerance}、実際 ${actual}`);
  }
}

// ---- calc.js ---------------------------------------------------------------

test("handoff の例：1/319・18回転・3万円 → 540回転、当たらない確率 約18.3%", () => {
  const r = missProbability({ budgetYen: 30000, ratePer1000Yen: 18, denominator: 319 });
  assertEqual(r.spins, 540, "回転数");
  assertClose(r.probability, Math.pow(318 / 319, 540), 1e-12, "確率");
  assertClose(r.probability, 0.1835, 0.0005, "確率");
});

test("小数の回転率でも回転数が 1 少なくならない（18.1 × 30 = 543）", () => {
  assertEqual(spinsFor(30000, 18.1), 543);
  // 100 × 4.35 は浮動小数点で 434.99999999999994 になる
  assertEqual(spinsFor(100000, 4.35), 435);
});

test("予算が 1 回転に満たないときは当たらない確率 100%", () => {
  const r = missProbability({ budgetYen: 1000, ratePer1000Yen: 0.5, denominator: 99 });
  assertEqual(r.spins, 0);
  assertEqual(r.probability, 1);
});

test("回転数が非常に多くても 0〜1 の範囲に収まる", () => {
  const r = missProbability({ budgetYen: 10_000_000, ratePer1000Yen: 500, denominator: 2 });
  assertEqual(r.probability >= 0 && r.probability <= 1, true);
});

test("半分の人が当たるまでの額：1/319・18回転 → 221回転 → 13,000円", () => {
  // (318/319)^220 > 0.5、(318/319)^221 < 0.5 なので 221 回転。221/18 = 12.28 → 13千円
  const yen = budgetForHitChance({ target: 0.5, ratePer1000Yen: 18, denominator: 319 });
  assertEqual(yen, 13000);
  const miss = missProbability({ budgetYen: yen, ratePer1000Yen: 18, denominator: 319 });
  assertEqual(miss.probability <= 0.5, true, "その額で当たる確率が 50% 以上");
  const less = missProbability({ budgetYen: yen - 1000, ratePer1000Yen: 18, denominator: 319 });
  assertEqual(less.probability > 0.5, true, "1000円少ないと 50% に届かない");
});

test("予算ごとの表：入力した予算が入り、小さい順で、重複しない", () => {
  const rows = budgetTable({ budgetYen: 15000, ratePer1000Yen: 18, denominator: 319 });
  assertEqual(rows.map((r) => r.budgetYen).join(","), "5000,10000,15000,20000,30000,50000");
  assertEqual(rows.filter((r) => r.isInput).length, 1);
  const same = budgetTable({ budgetYen: 30000, ratePer1000Yen: 18, denominator: 319 });
  assertEqual(same.length, 5, "表の金額と同じなら行は増えない");
});

test("数字の読み取り：全角・カンマ・円を受け付ける", () => {
  assertEqual(parseNumber("３００００"), 30000);
  assertEqual(parseNumber("30,000円"), 30000);
  assertEqual(parseNumber(" 319.7 "), 319.7);
  assertEqual(parseNumber("３１９．７"), 319.7);
  assertEqual(parseNumber("3万"), 30000);
  assertEqual(parseNumber("２万円"), 20000);
  assertEqual(parseNumber("1.5万"), 15000);
  assertEqual(parseNumber("0.7万"), 7000);
});

test("数字の読み取り：数字でないもの・負数・指数表記は NaN", () => {
  for (const bad of ["", "abc", "-5", "1e3", "1/319", "12.", ".5", "0x10", "万", "3万5000", "万3"]) {
    assertEqual(Number.isNaN(parseNumber(bad)), true, bad);
  }
});

test("入力チェック：上限だけでも始められる", () => {
  const { values, errors } = validateSetup({ limit: "3万", denominator: "", rate: "" });
  assertEqual(Object.keys(errors).length, 0);
  assertEqual(values.limit, 30000);
  assertEqual(values.denominator, null);
  assertEqual(values.rate, null);
});

test("入力チェック：確率と回転数もそろっていれば数値で返す", () => {
  const { values, errors } = validateSetup({ limit: "30000", denominator: "319.7", rate: "18" });
  assertEqual(Object.keys(errors).length, 0);
  assertEqual(values.denominator, 319.7);
  assertEqual(values.rate, 18);
});

test("入力チェック：空・文字・範囲外を項目ごとに返す", () => {
  const { errors } = validateSetup({ limit: "", denominator: "abc", rate: "999" });
  assertEqual(errors.limit.includes("上限を入れてね"), true, "空");
  assertEqual(errors.denominator.includes("数字で"), true, "文字");
  assertEqual(errors.rate.includes("1〜500"), true, "範囲外");
  assertEqual(validateSetup({ limit: "500" }).errors.limit.includes("1,000〜10,000,000"), true, "上限の範囲外");
});

test("入力チェック：出玉と交換額は整数だけ、交換額は 0 円も受け付ける", () => {
  assertEqual(validateField("balls", "1,500").value, 1500);
  assertEqual(validateField("balls", "1500.5").error.includes("整数で"), true, "小数");
  assertEqual(validateField("balls", "0").error.includes("1〜1,000,000"), true, "0発");
  assertEqual(validateField("payout", "0").value, 0);
  assertEqual(validateField("payout", "3.5万").value, 35000);
  assertEqual(validateField("payout", "").error.includes("交換した金額を入れてね"), true, "空");
});

test("入力チェック：確率と回転数の片方だけなら、もう片方を案内する", () => {
  assertEqual(validateSetup({ limit: "30000", denominator: "319", rate: "" }).errors.rate.includes("回転数も"), true);
  assertEqual(validateSetup({ limit: "30000", denominator: "", rate: "18" }).errors.denominator.includes("大当たり確率も"), true);
});

// ---- session.js ------------------------------------------------------------

const T0 = 1_765_000_000_000;

test("タップと取り消し", () => {
  let s = createSession({ limitYen: 30000, now: T0 });
  s = addTap(addTap(s, T0 + 1), T0 + 2);
  assertEqual(investedYen(s), 2000);
  s = undoTap(s);
  assertEqual(investedYen(s), 1000);
  s = undoTap(undoTap(s));
  assertEqual(investedYen(s), 0, "0 から取り消しても負にならない");
});

test("状態を書き換えず新しいオブジェクトを返す", () => {
  const s = createSession({ limitYen: 30000, now: T0 });
  const t = addTap(s, T0 + 1);
  assertEqual(s.taps.length, 0);
  assertEqual(t.taps.length, 1);
});

test("タップ数の上限を超えて記録しない", () => {
  let s = { ...createSession({ limitYen: 30000, now: T0 }), taps: new Array(MAX_TAPS).fill(T0) };
  s = addTap(s, T0 + 1);
  assertEqual(s.taps.length, MAX_TAPS);
});

test("上限の状態：80% 未満・80% 以上・100% 以上", () => {
  const base = createSession({ limitYen: 10000, now: T0 });
  const withTaps = (n) => ({ ...base, taps: new Array(n).fill(T0) });
  assertEqual(limitStatus(withTaps(7)).level, "ok");
  assertEqual(limitStatus(withTaps(8)).level, "warn");
  assertEqual(limitStatus(withTaps(8)).remainingYen, 2000);
  assertEqual(limitStatus(withTaps(10)).level, "over");
  assertEqual(limitStatus(withTaps(12)).overYen, 2000);
});

test("上限までに当たる人の割合：1/319・18回転・上限3万円 → 約8割", () => {
  const s = createSession({ limitYen: 30000, denominator: 319, ratePer1000Yen: 18, now: T0 });
  assertClose(hitShareWithinLimit(s), 1 - Math.pow(318 / 319, 540), 1e-12);
  assertEqual(Math.round(hitShareWithinLimit(s) * 10), 8);
  // 投資額が増えても「上限までに当たる割合」は変わらない
  assertEqual(hitShareWithinLimit({ ...s, taps: new Array(35).fill(T0) }), hitShareWithinLimit(s));
});

test("確率が分からない記録では当たる人の割合を出さない", () => {
  assertEqual(hitShareWithinLimit(createSession({ limitYen: 30000, now: T0 })), null);
});

test("当たりの記録：当たった時点の投資額を残し、当たり中はタップも当たりも受け付けない", () => {
  let s = createSession({ limitYen: 30000, now: T0 });
  for (let i = 0; i < 12; i++) s = addTap(s, T0 + i);
  s = markHit(s, T0 + 100);
  assertEqual(s.hit.investedYen, 12000);
  assertEqual(s.hitCount, 1);
  assertEqual(s.phase, "hit");
  assertEqual(hitWithinLimit(s), true);
  assertEqual(addTap(s, T0 + 101), s, "当たり中のタップ");
  assertEqual(markHit(s, T0 + 102), s, "当たり中の当たり");
  assertEqual(undoTap(s), s, "当たり中の取り消し");
});

test("当たった後の流れ：出玉を入れて持ち玉 → なくなる → 現金に戻る", () => {
  let s = createSession({ limitYen: 30000, denominator: 319, ratePer1000Yen: 18, now: T0 });
  s = markHit(addTap(s, T0 + 1), T0 + 2);
  assertEqual(continueWithBalls(endHit(s)).phase, "afterHit", "出玉を入れる前は続けられない");
  s = setBalls(endHit(s), 1500, 4);
  assertEqual(s.phase, "afterHit");
  s = continueWithBalls(s);
  assertEqual(s.phase, "balls");
  assertEqual(addTap(s, T0 + 3), s, "持ち玉中は現金のタップを受け付けない");
  s = markHit(s, T0 + 4);
  assertEqual(s.hitCount, 2, "持ち玉中の当たりは回数だけ増える");
  assertEqual(s.hit.at, T0 + 2, "最初の当たりは残す");
  s = continueWithBalls(setBalls(endHit(s), 3000, 4));
  assertEqual(s.balls, 3000);
  s = ballsGone(s);
  assertEqual(s.phase, "ballsGone");
  s = continueWithCash(s);
  assertEqual(s.phase, "cash");
  assertEqual(investedYen(addTap(s, T0 + 5)), 2000, "現金に戻ればタップできる");
});

test("段階に合わない操作は何も変えない", () => {
  const cash = createSession({ limitYen: 30000, now: T0 });
  for (const op of [endHit, undoHit, ballsGone, continueWithBalls, continueWithCash]) {
    assertEqual(op(cash), cash, op.name);
  }
  assertEqual(setBalls(cash, 1500, 4), cash, "setBalls");
});

test("当たりの取り消し：最初の当たりなら当たりなし、2回目以降なら持ち玉に戻す", () => {
  let s = markHit(addTap(createSession({ limitYen: 30000, now: T0 }), T0 + 1), T0 + 2);
  const first = undoHit(s);
  assertEqual(first.hit, null);
  assertEqual(first.hitCount, 0);
  assertEqual(first.phase, "cash");
  s = markHit(continueWithBalls(setBalls(endHit(s), 1500, 4)), T0 + 3);
  const second = undoHit(s);
  assertEqual(second.hitCount, 1);
  assertEqual(second.phase, "balls");
  assertEqual(second.balls, 1500);
});

test("持ち玉で当たる確率：1/319・18回転・4円・1,500発 → 108回転、約29%", () => {
  let s = createSession({ limitYen: 30000, denominator: 319, ratePer1000Yen: 18, now: T0 });
  s = setBalls(endHit(markHit(s, T0 + 1)), 1500, 4);
  const o = ballsOutlook(s);
  assertEqual(o.spins, 108);
  assertClose(o.hitProbability, 1 - Math.pow(318 / 319, 108), 1e-12);
  assertClose(o.hitProbability, 0.288, 0.001);
  assertEqual(ballsOutlook({ ...s, lendYen: 1 }).spins, 27, "1円パチなら 1/4");
  assertEqual(ballsOutlook({ ...s, denominator: null, ratePer1000Yen: null }), null, "確率が分からない");
  assertEqual(ballsOutlook(createSession({ limitYen: 30000, denominator: 319, ratePer1000Yen: 18, now: T0 })), null, "出玉なし");
});

test("上限を超えてからの当たりは『上限内』ではない", () => {
  let s = createSession({ limitYen: 10000, now: T0 });
  for (let i = 0; i < 11; i++) s = addTap(s, T0 + i);
  assertEqual(hitWithinLimit(markHit(s, T0 + 100)), false);
  assertEqual(hitWithinLimit(s), false, "当たりなし");
});

test("当たりの後に現金へ戻って取り消し、当たり時の額を下回ったら、当たり時の額もそろえる", () => {
  let s = createSession({ limitYen: 30000, now: T0 });
  s = markHit(addTap(addTap(s, T0 + 1), T0 + 2), T0 + 3);
  s = continueWithCash(ballsGone(continueWithBalls(setBalls(endHit(s), 500, 4))));
  s = undoTap(s);
  assertEqual(s.hit.investedYen, 1000);
  assertEqual(reviveSession(JSON.parse(JSON.stringify(s))) !== null, true, "保存しても読み戻せる");
});

test("12 時間以上前の記録は前回の記録扱い", () => {
  const s = createSession({ limitYen: 30000, now: T0 });
  assertEqual(isStale(s, T0 + 11 * 3600_000), false);
  assertEqual(isStale(s, T0 + 12 * 3600_000), true);
});

test("履歴の行は合計だけを持つ", () => {
  const s = addTap(createSession({ limitYen: 30000, now: T0 }), T0 + 1);
  const e = toHistoryEntry(s, T0 + 100);
  assertEqual(
    JSON.stringify(e),
    JSON.stringify({ startedAt: T0, endedAt: T0 + 100, limitYen: 30000, investedYen: 1000, hitInvestedYen: null, hitCount: 0, payoutYen: null }),
  );
  const hit = toHistoryEntry(markHit(s, T0 + 50), T0 + 100, 35000);
  assertEqual(hit.hitInvestedYen, 1000);
  assertEqual(hit.hitCount, 1);
  assertEqual(hit.payoutYen, 35000);
});

test("保存データの復元：正しいデータは同じ内容で戻る", () => {
  const s = addTap(createSession({ limitYen: 30000, denominator: 319.7, ratePer1000Yen: 18, now: T0 }), T0 + 5);
  const revived = reviveSession(JSON.parse(JSON.stringify(s)));
  assertEqual(JSON.stringify(revived), JSON.stringify(s));
  const withHit = markHit(s, T0 + 6);
  assertEqual(JSON.stringify(reviveSession(JSON.parse(JSON.stringify(withHit)))), JSON.stringify(withHit));
  const withBalls = continueWithBalls(setBalls(endHit(withHit), 1500, 0.5));
  assertEqual(JSON.stringify(reviveSession(JSON.parse(JSON.stringify(withBalls)))), JSON.stringify(withBalls));
});

test("保存データの復元：壊れたデータは捨てる", () => {
  const good = createSession({ limitYen: 30000, now: T0 });
  const bads = [
    null,
    "text",
    { ...good, version: 2 },
    { ...good, limitYen: "30000" },
    { ...good, limitYen: -1 },
    { ...good, limitYen: Infinity },
    { ...good, denominator: 319 }, // 回転数がない
    { ...good, denominator: 1, ratePer1000Yen: 18 },
    { ...good, taps: "x" },
    { ...good, taps: [T0, "x"] },
    { ...good, taps: new Array(MAX_TAPS + 1).fill(T0) },
    { ...good, startedAt: 1.5 },
    { ...good, hit: "yes" },
    { ...good, hit: { at: T0, investedYen: 1000 } }, // 使った額より多い
    { ...good, hit: { at: T0, investedYen: -1 } },
    { ...good, phase: "fever" },
    { ...good, phase: "hit" }, // 当たりがないのに当たり中
    { ...good, hitCount: 1 }, // 当たりがないのに回数がある
    { ...good, hitCount: 1.5 },
    { ...good, balls: 0 },
    { ...good, balls: 1500.5 },
    { ...good, lendYen: 3 },
  ];
  bads.forEach((b, i) => assertEqual(reviveSession(b), null, `#${i}`));
});

test("保存データの復元：当たりの項目が無い古いデータは『当たりなし』で読む", () => {
  const { hit, hitCount, phase, balls, lendYen, ...old } = createSession({ limitYen: 30000, now: T0 });
  const revived = reviveSession(old);
  assertEqual(revived.hit, null);
  assertEqual(revived.hitCount, 0);
  assertEqual(revived.phase, "cash");
});

test("保存データの復元：段階の項目が無い当たり済みのデータは『当たり中』で読む", () => {
  const s = markHit(addTap(createSession({ limitYen: 30000, now: T0 }), T0 + 1), T0 + 2);
  const { hitCount, phase, balls, lendYen, ...old } = s;
  const revived = reviveSession(old);
  assertEqual(revived.hitCount, 1);
  assertEqual(revived.phase, "hit");
});

test("保存データの復元：持ち玉中なのに出玉がないデータは捨てる", () => {
  const s = markHit(addTap(createSession({ limitYen: 30000, now: T0 }), T0 + 1), T0 + 2);
  assertEqual(reviveSession({ ...s, phase: "balls", balls: null }), null);
});

test("保存データの復元：余計な項目は落とす", () => {
  const revived = reviveSession({ ...createSession({ limitYen: 30000, now: T0 }), evil: "<img>" });
  assertEqual("evil" in revived, false);
});

test("履歴の復元：正しい行だけ残す", () => {
  const ok = { startedAt: T0, endedAt: T0 + 1, limitYen: 30000, investedYen: 5000 };
  const rows = reviveHistory([
    ok,
    { ...ok, investedYen: -1000 },
    null,
    { ...ok, extra: 1 },
    { ...ok, hitInvestedYen: "x" },
    { ...ok, payoutYen: -1 },
    { ...ok, hitInvestedYen: 3000, payoutYen: 40000 },
  ]);
  assertEqual(rows.length, 3);
  assertEqual("extra" in rows[1], false);
  assertEqual(rows[0].hitInvestedYen, null, "古い行は当たりなし");
  assertEqual(rows[0].hitCount, 0);
  assertEqual(rows[0].payoutYen, null);
  assertEqual(rows[2].hitCount, 1, "回数が無い当たり済みの行は 1 回");
  assertEqual(rows[2].payoutYen, 40000);
  assertEqual(reviveHistory("x").length, 0);
});

// ---- 結果の表示 ------------------------------------------------------------

const failed = results.filter((r) => !r.ok);
const list = document.getElementById("results");
for (const r of results) {
  const li = document.createElement("li");
  li.className = r.ok ? "pass" : "fail";
  li.textContent = r.ok ? `成功：${r.name}` : `失敗：${r.name} — ${r.message}`;
  list.append(li);
}
const summary = document.getElementById("summary");
summary.textContent = `${results.length} 件中 ${results.length - failed.length} 件成功`;
summary.className = failed.length === 0 ? "pass" : "fail";
window.testResults = { total: results.length, failed };
