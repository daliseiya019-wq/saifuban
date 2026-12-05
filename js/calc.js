// 確率の計算と入力チェック（画面に依存しない純粋な関数）。
// 金額は円、回転率は「1000円あたりの回転数」にそろえる。
// ボーダーや出玉は使わない。権利と精度の問題があるため（docs/requirements.md）。

/** 入力の許容範囲。docs/requirements.md と合わせること */
export const INPUT_RANGE = {
  denominator: { min: 2, max: 9999 },
  rate: { min: 1, max: 500 },
  limit: { min: 1000, max: 10_000_000 },
  balls: { min: 1, max: 1_000_000 },
  payout: { min: 0, max: 100_000_000 },
};

/** 予算ごとの表に必ず出す金額 */
export const TABLE_BUDGETS = [5000, 10000, 20000, 30000, 50000];

// 0.1 などの小数を掛けたときの誤差 (539.99999…) で 1 回転少なくならないようにする
const EPSILON = 1e-9;

/** 予算で回せる回転数 */
export function spinsFor(budgetYen, ratePer1000Yen) {
  return Math.floor((budgetYen / 1000) * ratePer1000Yen + EPSILON);
}

/**
 * 予算を使い切るまでに一度も当たらない確率。
 * 1 回転ごとの当選確率 1/P で N 回転ハズレ続ける確率 (1 − 1/P)^N。
 * N が大きくても精度が落ちないよう log1p で計算する。
 */
export function missProbability({ budgetYen, ratePer1000Yen, denominator }) {
  const spins = spinsFor(budgetYen, ratePer1000Yen);
  if (spins <= 0) return { spins: 0, probability: 1 };
  return { spins, probability: Math.exp(spins * Math.log1p(-1 / denominator)) };
}

/**
 * 当たる確率が target (0〜1) に届くのに必要な金額。1000円単位に切り上げる。
 * 「半分の人はこの額までに当たる」の表示に使う。
 */
export function budgetForHitChance({ target, ratePer1000Yen, denominator }) {
  const spins = Math.ceil(Math.log1p(-target) / Math.log1p(-1 / denominator) - EPSILON);
  return Math.ceil(spins / ratePer1000Yen - EPSILON) * 1000;
}

/** 予算ごとの表の行。入力した予算も含め、金額の小さい順に並べる */
export function budgetTable({ budgetYen, ratePer1000Yen, denominator }) {
  const budgets = [...new Set([...TABLE_BUDGETS, budgetYen])].sort((a, b) => a - b);
  return budgets.map((yen) => {
    const miss = missProbability({ budgetYen: yen, ratePer1000Yen, denominator });
    return { budgetYen: yen, spins: miss.spins, missProbability: miss.probability, isInput: yen === budgetYen };
  });
}

/**
 * 入力欄の文字列を数値にする。全角数字・全角ピリオド・カンマ・「円」を許す。
 * 金額は「3万」「1.5万円」のような書き方も多いので、末尾の「万」も受け付ける。
 * 数値として読めなければ NaN。
 */
export function parseNumber(text) {
  const normalized = String(text ?? "")
    .trim()
    .replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，円\s]/g, "");
  const match = /^(\d+(?:\.\d+)?)(万)?$/.exec(normalized);
  if (!match) return NaN;
  const value = Number(match[1]);
  // 1.5万 などの掛け算で 15000.000000000002 にならないよう、万のときは円単位に丸める
  return match[2] ? Math.round(value * 10000) : value;
}

const FIELD_LABEL = {
  limit: { name: "上限", example: "30000" },
  denominator: { name: "大当たり確率", example: "319.7" },
  rate: { name: "回転数", example: "18" },
  balls: { name: "出た玉", example: "1500" },
  payout: { name: "交換した金額", example: "35000" },
};

/** 小数を受け付けない項目（玉の数・円） */
const INTEGER_FIELDS = new Set(["limit", "balls", "payout"]);

/**
 * 1 つの入力欄を検証する。エラー文は画面の口調（友だち口調）に合わせる。
 * @returns {{ value: number } | { error: string }}
 */
export function validateField(field, rawText) {
  const { min, max } = INPUT_RANGE[field];
  const { name, example } = FIELD_LABEL[field];
  const text = String(rawText ?? "").trim();
  const value = parseNumber(text);
  if (text === "") return { error: `${name}を入れてね（例：${example}）` };
  if (Number.isNaN(value)) return { error: `${name}は数字で入れてね（例：${example}）` };
  if (INTEGER_FIELDS.has(field) && !Number.isInteger(value)) return { error: `${name}は整数で入れてね（例：${example}）` };
  if (value < min || value > max) {
    return { error: `${name}は ${min.toLocaleString("ja-JP")}〜${max.toLocaleString("ja-JP")} の間で入れてね` };
  }
  return { value };
}

/**
 * 始める前の入力を検証する。上限は必須。大当たり確率と回転数は任意だが、片方だけでは計算できないので両方そろえる。
 * @param {{ limit: string, denominator: string, rate: string }} raw 入力欄の文字列
 * @returns {{ values: { limit?: number, denominator: number|null, rate: number|null }, errors: Record<string, string> }}
 */
export function validateSetup(raw) {
  const values = { denominator: null, rate: null };
  const errors = {};
  const limit = validateField("limit", raw.limit);
  if (limit.error) errors.limit = limit.error;
  else values.limit = limit.value;

  const hasDenominator = String(raw.denominator ?? "").trim() !== "";
  const hasRate = String(raw.rate ?? "").trim() !== "";
  if (hasDenominator || hasRate) {
    for (const field of ["denominator", "rate"]) {
      const result = validateField(field, raw[field]);
      if (result.error) errors[field] = result.error;
      else values[field] = result.value;
    }
    // 片方だけ入っているときは「もう片方も」と案内する（空欄エラーの文より分かりやすい）
    if (!hasDenominator) errors.denominator = "回転数で計算するには、大当たり確率も入れてね（例：319.7）";
    if (!hasRate) errors.rate = "大当たり確率で計算するには、回転数も入れてね（例：18）";
  }
  return { values, errors };
}
