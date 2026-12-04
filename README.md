# Portfolio workspace

pnpm モノレポ。ポートフォリオは `site/` に配置しています。

## 開発

Node.js 22.23.4 以上（偶数のメジャーバージョン）、pnpm 10 を使用します。

```sh
pnpm install
pnpm dev
```

http://localhost:4321 で確認できます。

```sh
pnpm check
pnpm build
pnpm --filter @portfolio/site preview
```

ビルド出力は `site/dist/` です。

公開ページに `?for=ai` を付けると、HTMLの代わりに `text/markdown; charset=utf-8` で公開データを返します。`/?for=ai` はプロフィール・制作物・全活動・外部リンク、`/activity?for=ai` は全活動（新しい順、本文を含む）を返します。

通常アクセスのHTMLにも、同じMarkdownを非表示の `<pre id="ai-content" hidden data-format="text/markdown">` として埋め込みます。内容はHTMLエスケープされ、DOMの `textContent` から取得できます。

## 内容の差し替え

`site/src/data/portfolio.ts` の名前、自己紹介、スキル、制作物、活動、外部リンクを編集します。現在の内容はすべてサンプルです。制作物と外部リンクの `url` を設定するとリンクになります。未設定のリンクはクリックできません。

アイコンは `site/public/favicon.svg`、レイアウトと色は `site/src/pages/index.astro` で変更します。制作物の図形は仮のビジュアルです。

今後パッケージを追加するときは `pnpm-workspace.yaml` にパスを登録してください。

## 管理画面・D1

`admin/` はReactの管理画面とHono API、`packages/content/` は入力検証とMarkdown処理です。公開サイトはWorkers SSRでD1の公開版を取得します。以後 `portfolio.ts` は初期投入専用です。

### ローカル起動

```sh
pnpm install
cp admin/.dev.vars.example admin/.dev.vars
# .dev.vars の2つのキーをそれぞれ異なるランダムな値に変更
pnpm --filter @portfolio/admin db:migrate
pnpm --filter @portfolio/admin exec tsx ../scripts/seed.ts /tmp/portfolio-seed.sql
pnpm --filter @portfolio/admin exec wrangler d1 execute portfolio --local --persist-to ../.wrangler/state --file /tmp/portfolio-seed.sql
pnpm dev:api
# 別ターミナル
pnpm dev:admin
```

管理画面は **http://localhost:5173** で開きます（127.0.0.1ではOriginとパスキーのRP IDが一致しません）。初回のみセットアップキーを入力し、パスキーを作成、QRコードをGoogle Authenticatorなどで読み取って6桁コードを確認します。回復コードはその場で安全な場所に保存してください。その後はパスキーとTOTPの両方でログインします。

公開サイトを起動するときも同じローカルD1を使用します。

```sh
pnpm --filter @portfolio/site exec astro dev --host localhost
```

下書き保存後に「公開」を押すと、公開サイトの次のアクセスに反映されます。改行1つはAbout段落内の改行、空行は段落区切りです。Activity本文はMarkdown（生HTML不可）。日付は YYYY.MM または YYYY.MM.DD 形式です。

### 本番導入

1. Cloudflare D1に `portfolio` を作成し、両方の `wrangler.jsonc` の仮 `database_id` を同じ実IDに変更します。
2. admin設定の `ADMIN_ORIGIN` を `https://admin.namiyama.com`、`RP_ID` を `admin.namiyama.com` に変更します。パスキーはドメインに紐付くため、本番では改めて登録します。
3. `pnpm --filter @portfolio/admin exec wrangler secret put SETUP_SECRET` と `... secret put ENCRYPTION_SECRET` で異なる強い秘密値を登録します。暗号鍵は安全に保管し、既存TOTPがある状態で変更しないでください。
4. adminで `wrangler d1 migrations apply portfolio --remote`、seedスクリプトが作るSQLを `wrangler d1 execute portfolio --remote --file /tmp/portfolio-seed.sql` で投入します。seedは既存コンテンツを上書きしません。
5. 各アプリの `pnpm deploy` を実行し、Cloudflareでカスタムドメイン `namiyama.com` / `admin.namiyama.com` を各Workerへ割り当てます。初回登録後、セットアップ用シークレットは削除できます。

本リポジトリの設定追加だけでは本番へのリソース作成や公開は実行されません。ローカルの `.dev.vars` と `.wrangler` はGit管理外です。

### 認証の復旧

パスキーと認証アプリを使えない場合は、ログイン画面の「ログインできない場合」から回復コードだけでログインし、回復ログイン後の認証欄でパスキーと認証アプリを再登録してください。使用済みコードは再利用できず、回復ログイン時には既存セッションも無効になります。再登録時は回復コードも更新されます。パスキーは追加登録できます。

すべてのパスキーを紛失した場合は、Cloudflareアカウントへアクセスできる運用者が新しい `SETUP_SECRET` を設定し、adminから以下を実行して認証だけをリセットします。公開コンテンツは削除されません。全セッション・パスキー・TOTP・回復コードは無効になります。

```sh
pnpm exec wrangler d1 execute portfolio --remote --file ../scripts/reset-auth.sql
```

その後管理画面で初回登録します。ローカルの場合は `--remote` を `--local --persist-to ../.wrangler/state` に置き換えます。

### 検証

```sh
pnpm check
pnpm test
pnpm build
```

互換日付は、使用中のAstro開発ランタイムが対応する `2026-11-30` に設定しています。ランタイム更新後に日付を進めて検証してください。バインディングを変更した場合は各アプリで `pnpm exec wrangler types` を再実行します。
