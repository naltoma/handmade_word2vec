#!/usr/bin/env node
/*
 * build.js ― ソースを結合して単一HTML(word2vec.html)を生成する。
 * 使い方:  node build.js
 *
 * 問題集を追加・編集 → problems/*.json を編集して再実行するだけ。
 */
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const SRC = path.join(ROOT, "src");
const PROB_DIR = path.join(ROOT, "problems");
const OUT = path.join(ROOT, "word2vec.html");

// 問題集を読み込み（ファイル名順）
const problems = fs.readdirSync(PROB_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => {
    const raw = fs.readFileSync(path.join(PROB_DIR, f), "utf8");
    try { return JSON.parse(raw); }
    catch (e) { throw new Error("JSON parse error in " + f + ": " + e.message); }
  });

// 無効化された／不完全な問題は除外（disabled フラグ・words 無し）
const active = problems.filter((p) => p && !p.disabled && Array.isArray(p.words) && p.words.length);

// 難易度順に並べる（同難易度はファイル名順を維持）
active.sort((a, b) => (a.difficulty || 0) - (b.difficulty || 0));

const template = fs.readFileSync(path.join(SRC, "index.template.html"), "utf8");
const css = fs.readFileSync(path.join(SRC, "style.css"), "utf8");
const js = fs.readFileSync(path.join(SRC, "app.js"), "utf8");

// </script> による途中終了を防ぐためエスケープ
const problemsJson = JSON.stringify(active).replace(/<\//g, "<\\/");

const version = new Date().toISOString().replace("T", " ").slice(0, 16);

const html = template
  .replace("/*__STYLE__*/", () => css)
  .replace("__VERSION__", () => version)
  .replace("/*__PROBLEMS__*/", () => problemsJson)
  .replace("/*__APP__*/", () => js);

fs.writeFileSync(OUT, html, "utf8");
console.log("✓ built " + path.relative(ROOT, OUT) + "  (" + active.length + " problem sets, " +
  (Buffer.byteLength(html, "utf8") / 1024).toFixed(1) + " KB)");
