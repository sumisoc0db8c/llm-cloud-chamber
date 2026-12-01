# デジタル霧箱 — LLM-Driven Cloud Chamber

[![demo: GitHub Pages](https://img.shields.io/badge/demo-GitHub_Pages-222?style=flat&logo=github&logoColor=white)](https://sumisoc0db8c.github.io/llm-cloud-chamber/)
[![license: MIT](https://img.shields.io/badge/license-MIT-9dff8a?style=flat)](LICENSE)
![frontend: vanilla JS / no build](https://img.shields.io/badge/frontend-vanilla_JS_%2F_no_build-f7df1e?style=flat&logo=javascript&logoColor=black)
![python: 3.10+](https://img.shields.io/badge/python-3.10%2B-3776ab?style=flat&logo=python&logoColor=white)
![deps: uv](https://img.shields.io/badge/deps-uv-de5fe9?style=flat&logo=uv&logoColor=white)
![inference: llama.cpp](https://img.shields.io/badge/inference-llama.cpp-59e0c2?style=flat)
![tested on: Windows](https://img.shields.io/badge/tested_on-Windows-0078d4?style=flat)

![every step: 2 LLM calls](https://img.shields.io/badge/every_step-2_LLM_calls-6fd3ff?style=flat)
![vs Math.random(): ~3×10⁷× slower](https://img.shields.io/badge/vs_Math.random%28%29-~3%C3%9710%E2%81%B7%C3%97_slower-ff5a36?style=flat)
![scattering: feature, not a bug](https://img.shields.io/badge/scattering-feature%2C_not_a_bug-c79bff?style=flat)

`Math.random()` と足し算数行で済む霧箱シミュレーションを、**毎ステップの LLM 推論**で動かす、計算資源の無駄遣いアプリです。

- 粒子の X座標・Y座標を、それぞれ別の LLM 推論が計算します（1ステップ＝推論2回）
- 粒子種別（α線 / β線）だけは `Math.random()` で決めます。LLM に選ばせると、どのモデルも毎回同じ方を選んだためです
- LLM の計算ミスは「散乱」、255 超えは `% 256` の「オーバーフロー」として、そのまま描画します
- 推論を待つ間は物理時間が止まり、粒子の先端が赤く光ります

仕組みの解説は [blog/how-it-works.md](blog/how-it-works.md) にあります。

## 動作確認環境

動作を確認したのは **Windows + Chrome** だけです。macOS / Linux は未確認です。

## 使い方

### モックモード（LLM なし）

**デモ: https://sumisoc0db8c.github.io/llm-cloud-chamber/** を開いて「▶ 開始」を押すだけです。

手元で動かす場合も、`index.html` をブラウザで開くだけです。ビルドもサーバーも要りません。フォークして自分の GitHub Pages に置くときは、Settings → Pages → Branch: `main` / `/ (root)` を選んでください。

### 実機モード（ローカル LLM）

[uv](https://docs.astral.sh/uv/) と C/C++ コンパイラが必要です。

```bash
git clone https://github.com/sumisoc0db8c/llm-cloud-chamber.git
cd llm-cloud-chamber
uv sync                  # 初回のみ。llama-cpp-python をソースからビルドする（数分かかる）
uv run server/serve.py   # http://localhost:8000 で推論サーバーを起動
```

初回起動時に Hugging Face からモデル（約530MB）を自動でダウンロードします。起動したら、画面の **推論エンジン → llama-cpp-python** を選んで開始します。

```bash
uv run server/serve.py --preset gemma-3-270m                  # 別のプリセット
uv run server/serve.py --repo <HFリポジトリ> --file <xxx.gguf>  # 任意の GGUF
uv run server/serve.py --model-path ./models/xxx.gguf         # ダウンロード済みのファイル
uv run server/serve.py --threads 4 --port 8000
```

| プリセット | サイズ | 挙動 |
|---|---|---|
| `qwen2.5-0.5b`（既定） | 約530MB | 足し算の正解率は約9割。粒子が飛び、たまに散乱する |
| `gemma-3-270m` | 約290MB | ほぼ計算できず、粒子がほとんど動かない |
| `qwen3-0.6b` | 約640MB | 0 ばかり返す |

## 構成

```
.
├── index.html        # 画面
├── css/style.css
├── js/app.js         # アプリ本体（Vanilla JS、ビルド不要）
├── pyproject.toml    # 推論サーバーの依存（uv）
├── uv.lock
├── server/serve.py   # llama-cpp-python の推論サーバー
└── blog/             # 仕組みの解説
```

## トラブルシューティング

**`uv sync` でビルドに失敗する**
llama-cpp-python は PyPI にソース配布しかないため、手元でビルドします。C/C++ コンパイラを入れてください。

- Windows: Visual Studio または Build Tools の「C++ によるデスクトップ開発」
- macOS: `xcode-select --install`
- Linux: `gcc` / `g++`

**サーバー起動時に不正命令（illegal instruction）で落ちる**
Windows では `0xc000001d` と表示されます。CPU が対応していない命令でビルドされた llama-cpp-python が入っています。公式のビルド済み CPU wheel を使うとこうなりました。ソースからビルドし直してください（`uv sync --reinstall-package llama-cpp-python`）。

**画面のログに `推論失敗` が出て、3回で止まる**

- サーバーが起動しているか確認します。詳細設定の「接続テスト」で、1回だけ推論を試せます
- 詳細設定の「エンドポイント」が `http://localhost:8000/v1/chat/completions` になっているか確認します
- GitHub Pages（https）から localhost に接続するとき、Chrome ではローカルネットワークへのアクセス許可を求められることがあります（`serve.py` はこのために Private Network Access のヘッダーを返しています）。Safari などでブロックされる場合は、`uv run python -m http.server 5500` でローカル配信して `http://localhost:5500/` を開いてください

**設定をリセットしたい**
設定はブラウザの localStorage（キー `cloudChamber.v1`）に保存されています。消せば既定値に戻ります。URL パラメータでの上書きもできます（例: `index.html?mode=llamacpp&n=3`。使えるのは `mode` / `endpoint` / `model` / `n`）。

## ライセンス

[MIT](LICENSE)
