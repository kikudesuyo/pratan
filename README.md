# Pratan

英単語帳と辞書を組み合わせた英単語学習の Web アプリです。

https://pratan.kikudesuyo.dev

## 使い方

### アカウントの作成とログイン

1. 右上の「Signup」を開き、メールアドレスとパスワード (8 文字以上) を入力して作成します
2. 作成済みの場合は「Login」からログインします

ログインすると単語一覧 (Word List) が表示されます。

### 単語を追加する

1. 「Add a new word...」に英単語を入力して「+」を押します
2. 定義・類義語・派生語・例文が辞書から取得され、一覧に追加されます

辞書にない単語と、追加済みの単語は登録できません。

「Search for words...」に入力すると、その文字で始まる単語に絞り込めます。

### 単語の詳細を見る

一覧の単語を押すと詳細が開きます。「Definition」「Synonym」「Derivative」で定義・類義語・派生語を切り替えます。

### テストする

1. 一覧の下の「Start Word Test」、または右上の「☰」メニューの「Test」を開きます
2. 「Start Quiz」を押すと、登録した単語が順に出題されます
3. 定義と例文 (答えの単語は先頭の 1 文字以外が伏せられます) を見て単語を入力し、「Submit」を押します。大文字と小文字は区別しません
4. 正解すると次の問題へ進みます。不正解の場合は答えと解説が表示されるので、「Next Question」で進みます
5. 最後に正解数が表示されます。「Restart Quiz」でやり直せます

### メニュー

右上の「☰」から、単語一覧 (Home)、テスト (Test)、ログアウト (Signout)、GitHub のリポジトリを開けます。

### 注意

ページを再読み込みするとログアウトした表示になります。もう一度ログインしてください ([#38](https://github.com/kikudesuyo/pratan/issues/38))。

## 構成

| 部分 | 技術 | 配置先 |
| --- | --- | --- |
| フロントエンド | React, TypeScript, Vite, Tailwind CSS | Cloudflare Workers (静的配信) |
| API (`api/`) | TypeScript, Hono, Node.js | Cloud Run `pratan-api` (GCP プロジェクト `pratan-714`) |
| データベース | PostgreSQL | Neon |
| 辞書 | Merriam-Webster (シソーラス), Wordnik (例文) | 外部 API |

## ローカルでの開発

Node.js 22 以上を使います。

### フロントエンド

```sh
npm ci
cp .env.example .env   # VITE_API_BASE_URL=http://localhost:8080
npm run dev            # http://localhost:5173
```

ほかのコマンドは `npm run lint`、`npm run build`、`npm run preview` です。

### API

次の環境変数をシェルに設定してから起動します (`.env` は自動では読み込まれません)。

| 変数 | 内容 |
| --- | --- |
| `DATABASE_URL` | 開発用の Neon ブランチの接続文字列 (必須) |
| `JWT_SECRET` | トークンの署名鍵。ローカル用の任意の値 (必須) |
| `MW_API_KEY` | Merriam-Webster の API キー |
| `WORDNIK_API_KEY` | Wordnik の API キー |
| `FIREBASE_SCRYPT_SIGNER_KEY` など 4 つ | Firebase から移行したアカウントの旧パスワード照合用 (任意。[api/README.md](api/README.md) を参照) |
| `ALLOWED_ORIGINS` | 許可するオリジン (カンマ区切り)。ローカルでは `http://localhost:5173` |

```sh
cd api
npm ci
npm run migrate   # 空の DB にだけ実行 (スキーマを作成)
npm run dev       # http://localhost:8080
```

テストは `TEST_DATABASE_URL` に Neon のテストブランチを指定して `npm test` を実行します。エンドポイントなどは [api/README.md](api/README.md) を参照してください。

## デプロイ

### API

`main` の `api/` (または `.github/workflows/deploy-api.yml`) が変わると、GitHub Actions が Cloud Run へ自動でデプロイします。

- 認証は Workload Identity Federation で、サービスアカウントの鍵は使いません
- 使うリポジトリ変数は `GCP_WORKLOAD_IDENTITY_PROVIDER` と `GCP_DEPLOY_SERVICE_ACCOUNT` です
- 機密値は Google Secret Manager に保存し、Cloud Run から参照します。GitHub Secrets は使いません

### フロントエンド

自動デプロイはありません。`main` を取り込んだ状態で、次のコマンドを実行します。

```sh
npm ci
npm run build    # 本番の API の URL は .env.production から読み込む
npm run deploy   # wrangler deploy
```
