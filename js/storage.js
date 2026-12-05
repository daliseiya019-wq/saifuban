// localStorage の読み書き。データはこの端末のブラウザにだけ置き、どこにも送らない。
// プライベートブラウズなどで保存できない環境でも例外を外に出さず、成否を返す。

import { reviveHistory, reviveSession } from "./session.js";

const SESSION_KEY = "saifuban:session:v1";
const HISTORY_KEY = "saifuban:history:v1";
/** 履歴の最大件数。毎日使っても 10 年分ほど */
const MAX_HISTORY = 4000;

function readJson(key) {
  try {
    const text = localStorage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function remove(key) {
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** 保存できる環境か（書いて消してみる） */
export function isStorageAvailable() {
  const probe = "saifuban:probe";
  return writeJson(probe, 1) && remove(probe);
}

/** 今の記録。無い・壊れているときは null */
export function loadSession() {
  return reviveSession(readJson(SESSION_KEY));
}

export function saveSession(session) {
  return writeJson(SESSION_KEY, session);
}

/** 記録を締めて履歴に移す */
export function finishSession(entry) {
  const history = reviveHistory(readJson(HISTORY_KEY));
  history.push(entry);
  const saved = writeJson(HISTORY_KEY, history.slice(-MAX_HISTORY));
  return remove(SESSION_KEY) && saved;
}

/** 保存した記録をすべて消す */
export function clearAll() {
  const a = remove(SESSION_KEY);
  const b = remove(HISTORY_KEY);
  return a && b;
}
