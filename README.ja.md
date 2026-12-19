# Jev Learning Quest

[English](README.md) | 日本語

使える時間と分野から、判断AI **Jev** が「今日やる1つ」を選び、理解度と復習の要否を判定する学習Webアプリです。

**[アプリを開く](https://todays-learning-quest.vercel.app/)** · [ローカルで動かす](#ローカルで動かす) · [構成図](docs/architecture.md) · [検証](verification/README.md)

## 学習の流れ

```mermaid
flowchart LR
  A["分野・問題数を選ぶ"] --> B["Jev またはルールが1つ提案"]
  B --> C["思い出して答える"]
  C --> D["答えを見て判定"]
  D --> E["学習結果を保存"]
  E --> F["後日、間隔を空けて復習"]
```

- **まず思い出す。** 答えは「答えを見る」まで隠れ、見ただけでは正解になりません。
- **間隔反復で復習。** 間違えた問題は翌日、正解した問題は間をあけて再出題されます。分野ごとの正答率から弱点も出します。
- **中断しても安全。** 未保存の答案はオフライン時も保持され、オンライン復帰時に自動で送られます（オフラインで解けるのはIPAの一問一答のみ。クラウド資格の問題はオンライン必須）。
- **Jev の判断は3つだけ。** 候補から1つ選ぶ Choice、理解度の Score、復習要否の Noul。文章は生成しません。キー未設定でもルール選定で全機能を使えます。

画面の仕様は [暗記UIのメモ](docs/memorization-ui.md) にあります。

## 収録内容

| 分野 | 内容 |
| :--- | :--- |
| ネットワークスペシャリスト（NW） | 2021〜2025年春期の計300問題単位（午前275問は自動採点、午後25問は設問別に自己採点）。IPA原本を画像で表示 |
| 情報処理安全確保支援士（支援士） | 午前I・IIの一問一答 1,050問（応用情報800問＋支援士250問）と、午後・科目Bの記述式45問（IPA公式PDFへのリンク） |
| 基本情報技術者（FE） | 練習問題 200問 |
| AWS | AIF-C01 / CLF-C02 / SAA-C03 / SAP-C02、各200問 |
| GCP | 基礎AI・基礎・中級・上級の全8コース、各200問 |
| Claude | CCDV-F 練習問題 200問 |
| G検定 | 練習問題 150問 |

いずれも公式試験問題そのものではなく、公開資料・出題テーマをもとにしたオリジナル問題です（NWの過去問本体と支援士の記述式はIPA公式資料への案内・画像表示）。詳しくは [資格別コース](docs/cloud-courses.md) と [NW教材](docs/network-exam-learning.md) を参照してください。

> 旧分野（AI・クラウド・セキュリティの読み物）は、データを残したまま画面・おすすめ・集計から外しています。

## 実行方法

|  | クラウド版 | ローカル版 |
| :--- | :--- | :--- |
| 動かす場所 | Vercel + Supabase | 自分のPC（`npm start`） |
| ログイン | GitHub ログイン＋許可リスト | なし（`127.0.0.1` のみ） |
| 保存先 | Supabase Postgres（ユーザー別・RLS） | `data/store.json` |
| Jev APIキー | Vercel の環境変数 `JEV_API_KEY` | 設定画面で保存、または環境変数 |

### ローカルで動かす

Node.js は [`.nvmrc`](.nvmrc) のバージョンを推奨します。通常のローカル学習はキー不要です。

```bash
npm start
# http://localhost:3000 を開く
```

設定タブで Jev の APIキーを貼ると Jev 選定になり、未設定のままならルール選定で動きます。

### クラウド版をデプロイする（20〜30分）

1. **Supabase**: プロジェクトを作り、SQL Editor で [supabase/schema.sql](supabase/schema.sql) を実行し、自分のメールアドレスを `allowed_users` に追加する。Project URL と Publishable key を控える（`service_role` キーは使わない）。
2. **GitHub ログイン**: GitHub で OAuth App を作り（コールバックは `https://<Supabase>.supabase.co/auth/v1/callback`）、Supabase の GitHub プロバイダーに Client ID / Secret を登録して有効化する。
3. **Vercel**: このリポジトリをインポートし（Framework Preset は Other）、下表の環境変数を登録して Deploy する。
4. **戻り先の登録**: Supabase の URL Configuration と GitHub OAuth App の Homepage URL に、Vercel の URL を登録する。
5. **確認**: Vercel の URL で GitHub ログインし、右上が「Jev 有効」になれば完了。許可リスト外のアカウントは利用できません。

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

全体像は次の構成図と [docs/architecture.md](docs/architecture.md) にあります。

![システム構成](docs/diagrams/system-architecture.svg)

## 開発

```bash
npm install --no-audit --no-fund
npm run check
npm test
lean verification/QuizIndex.lean
```

ビルドや lint はありません。CI（`.github/workflows/test.yml`）が PR と `main` への push で check と test を実行し、Playwright による実画面テスト（`test_learning_ui.js`）も別ジョブで回します。

| ディレクトリ | 役割 |
| :--- | :--- |
| [api/](api) | Vercel Function の入り口（`/api/*`） |
| [lib/](lib) | API・クエスト選定・一問一答・保存・セキュリティ。同梱教材は [lib/content/](lib/content) |
| [public/](public) | 画面、PWA、NW の原本画像 |
| [supabase/](supabase) | テーブルと RLS ポリシー |
| [docs/](docs) | ドキュメントと図の元データ（[一覧](docs/README.md)） |
| [scripts/](scripts) | NW 取り込み、図の描画、旧分野データの手動更新 |

[軽量化の狙い、Leanの証明範囲、再現手順](verification/README.md)を参照。教材一覧は開いたときに取得し、オフライン用のIPA問題はこれまでどおり事前に用意します。

## 注意事項

- 未収録の解説は「未収録」と表示し、推測で補いません。一問一答の通常の選択肢は他カードの答えから作る練習用で、IPA の公式選択肢ではありません。
- 学習データは空の状態から始まります（旧バージョンのサンプルデータは読み込み時に自動で除去）。

## 関連ドキュメント

- [ドキュメント一覧](docs/README.md) — 目的別の入口
- [構成図](docs/architecture.md) ／ [資格別コース](docs/cloud-courses.md) ／ [AWSコースと旧分野の整理](docs/aws-courses.md)
- [暗記UIのメモ](docs/memorization-ui.md) ／ [NW過去問の提供範囲](docs/network-exam-learning.md) ／ [NW教材の資料照合](docs/nw-content-qa.md)
