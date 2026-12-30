# pratan-api

Cloud Run 上で動く API (TypeScript / Hono / Node 22 / Neon)。

## 環境変数

`DATABASE_URL`, `JWT_SECRET`, `MW_API_KEY`, `WORDNIK_API_KEY`, `ALLOWED_ORIGINS` (カンマ区切り), `PORT` (既定 8080)

Firebase 移行アカウント用 (4つ全部そろったときだけ有効): `FIREBASE_SCRYPT_SIGNER_KEY`, `FIREBASE_SCRYPT_SALT_SEPARATOR`, `FIREBASE_SCRYPT_ROUNDS`, `FIREBASE_SCRYPT_MEM_COST`

テストや手元確認用に辞書 API の向き先を変えられる: `MW_BASE_URL`, `WORDNIK_BASE_URL`

## コマンド

- `npm run dev` ローカル起動
- `npm run migrate` `db/schema.sql` を `DATABASE_URL` に適用 (新規 DB 用、冪等ではない)
- `TEST_DATABASE_URL=<Neon のテストブランチ> npm test` テスト (辞書 API は fetch をモック)
- `docker build -t pratan-api .`

## エンドポイント

`GET /health`, `POST /auth/signup`, `POST /auth/login`, `GET /words`, `POST /words`
