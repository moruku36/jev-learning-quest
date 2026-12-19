# システム構成と図

Jev Learning Quest の構成図です。図は [Pele](https://pele.run)（Mermaid → SVG のレンダラー）で [`docs/diagrams/*.mmd`](diagrams)（Mermaid）から SVG にしています。作り直す手順は末尾を参照してください。

## 1. クラウド版とローカル版の構成

![クラウドとローカルの認証・保存先・外部AIの接続](diagrams/system-architecture.svg)

[図の元データ](diagrams/system-architecture.mmd) · [English diagram](diagrams/system-architecture.en.svg)

| 境界 | クラウド版 | ローカル版 |
| --- | --- | --- |
| 画面とAPI | Vercelの静的配信と `/api/*` | `server.js` が既定で `127.0.0.1` に配信 |
| ログイン | Supabase AuthとGitHub OAuth。API側で利用者を検証し許可リストを確認 | なし |
| 保存 | 本人のトークンでSupabase Postgresにアクセス。行レベルセキュリティ（RLS）でユーザーを分離 | `data/store.json` |
| AI | 有効な設定がある場合にのみ、サーバーがJevの判断やClaudeの添削を呼び出す | 同左。なくてもルール選定で学習可能 |

Jevの判断は候補選択・理解度・復習要否の3つです。Claude添削は任意で、明示的に依頼した記述答案などを処理します。画面の静的ファイルはService Workerがキャッシュしますが、API応答はキャッシュしません。IPA一問一答のオフライン用デッキと未送信結果は別にブラウザへ保存し、復帰時に同期します。教材一覧は必要になってから取得します。

[導入と環境変数](deployment.md) · [軽量化・検証](../verification/README.md)

## 2. コードの構成

`lib/bootstrap.js` が環境変数から local / cloud を判定し、クラウド設定が不足していれば全 API を 503 で拒否します（fail closed）。

![code-structure](diagrams/code-structure.svg)

<sub>元データ: [code-structure.mmd](diagrams/code-structure.mmd)</sub>

## 3. ログインから今日のクエストまで

![login-quest-sequence](diagrams/login-quest-sequence.svg)

<sub>元データ: [login-quest-sequence.mmd](diagrams/login-quest-sequence.mmd)</sub>

## 4. 一問一答の学習フロー

NW 午前・支援士・AWS 共通の「答えを見る → 自己判定」です。答えを見ただけでは正解扱いにならず、次の問題へは自動で進みません。詳細は [暗記のための学習画面](memorization-ui.md)。

![recall-flow](diagrams/recall-flow.svg)

<sub>元データ: [recall-flow.mmd](diagrams/recall-flow.mmd)</sub>

## 5. 学習分野の範囲

詳細は [AWS・GCP の資格別一問一答](cloud-courses.md) と [AWSコースと旧分野の整理](aws-courses.md)。

![learning-scope](diagrams/learning-scope.svg)

<sub>元データ: [learning-scope.mmd](diagrams/learning-scope.mmd)</sub>

## 6. テストとデプロイ

![ci-and-deploy](diagrams/ci-and-deploy.svg)

<sub>元データ: [ci-and-deploy.mmd](diagrams/ci-and-deploy.mmd)</sub>

旧分野の週次更新（[weekly-reading-updates.md](weekly-reading-updates.md)）は 2026-10-22 に停止しました（GitHub Actions 上で無効化し、`update-content.yml` から schedule を外し、手動実行のみ）。図中の点線はその停止済みの経路です。

## 図を Pele で SVG にする

[Pele](https://pele.run) は Mermaid を SVG にするライブラリ（MIT、依存なし）です。`.mmd` を編集したら次を実行すると（日本語の幅を測る処理を含む）、同じ場所に `.svg` が出力されます。

```bash
npm install --no-save pele
node scripts/render-diagrams.mjs
```
