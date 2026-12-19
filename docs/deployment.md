# クラウド導入ガイド

普段の使い方は[README](../README.ja.md)、接続と保存の関係は[構成図](architecture.md)を参照。

## 初回セットアップ

1. **Supabase**: プロジェクトを作り、SQL Editor で [supabase/schema.sql](../supabase/schema.sql) を実行し、自分のメールアドレスを `allowed_users` に追加する。Project URL と Publishable key を控える（`service_role` キーは使わない）。
2. **GitHub ログイン**: GitHub で OAuth App を作り（コールバックは `https://<Supabase>.supabase.co/auth/v1/callback`）、Supabase の GitHub プロバイダーに Client ID / Secret を登録して有効化する。
3. **Vercel**: このリポジトリをインポートし（Framework Preset は Other）、下表の環境変数を登録して Deploy する。
4. **戻り先の登録**: Supabase の URL Configuration と GitHub OAuth App の Homepage URL に、Vercel の URL を登録する。
5. **確認**: Vercel の URL で GitHub ログインし、学習画面が表示されることを確認する。Jevキーは任意で、未設定ならルールで選定する。許可リスト外のアカウントは利用できない。

ローカルの学習データは「設定 → バックアップ」で書き出し、クラウド版の「設定 → バックアップから復元」で移せます。

## 環境変数

| 変数 | 既定値 | 説明 |
| :--- | :--- | :--- |
| `SUPABASE_URL` | なし | 設定するとクラウド版（ログイン＋Supabase）で動く |
| `SUPABASE_ANON_KEY` | なし | Supabase の Publishable key（ブラウザにも渡る公開用キー） |
| `JEV_API_KEY` | なし | Jev APIキー（Sensitive で登録。ローカルでは画面保存より優先） |
| `ANTHROPIC_API_KEY` | なし | Claude APIキー（任意）。記述答案の添削に使う |
| `PORT` | `3000` | ローカル版の待ち受けポート |
| `HOST` | `127.0.0.1` | ローカル版の待ち受けアドレス |
| `LQ_DATA_DIR` | `./data` | ローカル版のデータ保存先 |
| `JEV_API_URL` | `https://api.typesafe.ai/v1/systemone` | Jev API のエンドポイント（テスト用） |

## セキュリティの要点

- 未許可アカウントの遮断は、GitHub ログイン＋許可リストと、Postgres の行レベルセキュリティ（RLS）の両方で実施。サーバーは `service_role` キーを使わず、本人のトークンでのみ DB に触ります。
- クラウドのAPIキーは環境変数（Sensitive）に置き、ブラウザ・DB・ログ・バックアップに出しません。
- Supabase の設定が足りない Vercel 環境では、全 API を 503 で拒否します（fail closed）。
- 厳格な CSP、表示時の HTML エスケープ、外部スクリプトのバージョン固定＋SRI、HSTS、`Authorization: Bearer` 認証（Cookie・CORS なし）で守ります。
- Jev は30回/分、Claude 添削は20回/時のレート制限があります。Service Worker は `/api/*` をキャッシュしません。
