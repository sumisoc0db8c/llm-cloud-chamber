"""
デジタル霧箱 用のローカル推論サーバー（Ollama 不要）

llama-cpp-python の OpenAI 互換サーバーを、CPU 向けの極小モデルで立ち上げます。
初回起動時に Hugging Face から GGUF を自動ダウンロードします。

    uv sync
    uv run server/serve.py                        # Qwen2.5 0.5B Instruct（既定）
    uv run server/serve.py --preset gemma-3-270m  # 最軽量。ただし計算せず座標がほぼ動かない

起動後、ブラウザ側で「llama-cpp-python」を選んで開始してください。
エンドポイント: http://localhost:8000/v1/chat/completions
"""

from __future__ import annotations

import argparse
import os
from typing import Any, Awaitable, Callable

# ASGI の型（依存を増やさないよう最小限の別名で表現）
Scope = dict[str, Any]
Message = dict[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]

PRESETS: dict[str, tuple[str, str]] = {
    # 約 530MB。足し算の正解率 約9割＝粒子がちゃんと飛び、たまに ±1 散乱する（既定）
    "qwen2.5-0.5b": ("Qwen/Qwen2.5-0.5B-Instruct-GGUF", "qwen2.5-0.5b-instruct-q8_0.gguf"),
    # 約 290MB。計算せずプロンプト中の数字をコピーするだけ＝粒子がほぼ動かない
    "gemma-3-270m": ("ggml-org/gemma-3-270m-it-GGUF", "gemma-3-270m-it-Q8_0.gguf"),
    # 約 640MB。<think> を出そうとして grammar に阻まれ、0 ばかり返す
    "qwen3-0.6b": ("Qwen/Qwen3-0.6B-GGUF", "Qwen3-0.6B-Q8_0.gguf"),
}
DEFAULT_PRESET = "qwen2.5-0.5b"


class PrivateNetworkAccess:
    """https のページ（GitHub Pages 等）から localhost を叩くときの
    Private Network Access プリフライト用ヘッダーを付与する ASGI ミドルウェア。"""

    def __init__(self, app: ASGIApp) -> None:
        """ラップ対象の ASGI アプリを受け取る。"""
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """HTTP レスポンスの開始時にヘッダーを1つ追加して、元のアプリへ委譲する。"""
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.append((b"access-control-allow-private-network", b"true"))
                message["headers"] = headers
            await send(message)

        return await self.app(scope, receive, send_wrapper)


def main() -> None:
    """引数を解釈し、モデルを用意して OpenAI 互換サーバーを起動する。"""
    ap =argparse.ArgumentParser(description="Cloud Chamber local LLM server")
    ap.add_argument("--preset", choices=PRESETS, default=DEFAULT_PRESET)
    ap.add_argument("--repo", help="Hugging Face のリポジトリ（--preset を上書き）")
    ap.add_argument("--file", help="GGUF ファイル名（--repo と一緒に指定）")
    ap.add_argument("--model-path", help="ダウンロード済み GGUF のローカルパス")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--threads", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    ap.add_argument("--ctx", type=int, default=512, help="コンテキスト長（プロンプトは短いので小さくて良い）")
    args = ap.parse_args()

    if args.model_path:
        model_path = args.model_path
    else:
        from huggingface_hub import hf_hub_download

        repo, fname = PRESETS[args.preset]
        if args.repo:
            if not args.file:
                ap.error("--repo を使うときは --file も指定してください")
            repo, fname = args.repo, args.file
        print(f"[serve] downloading {repo}/{fname} (初回のみ)")
        model_path = hf_hub_download(repo_id=repo, filename=fname)

    import uvicorn
    from llama_cpp.server.app import create_app
    from llama_cpp.server.settings import ModelSettings, ServerSettings

    alias = os.path.splitext(os.path.basename(model_path))[0]
    app = create_app(  # CORS（allow_origins=["*"]）は create_app 内で有効化済み
        server_settings=ServerSettings(host=args.host, port=args.port),
        model_settings=[
            ModelSettings(
                model=model_path,
                model_alias=alias,
                n_ctx=args.ctx,
                n_threads=args.threads,
                n_gpu_layers=0,  # CPU only
                verbose=False,
            )
        ],
    )
    print(f"[serve] model={alias} threads={args.threads}")
    print(f"[serve] endpoint: http://{args.host}:{args.port}/v1/chat/completions")
    uvicorn.run(PrivateNetworkAccess(app), host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
