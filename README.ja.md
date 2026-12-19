# Jev 学習クエスト

[English](README.md) ｜ 日本語

**今日は何を解く？** 分野と問題数を選ぶと、Jevが今日の課題を1つ提案します。答えを見る前に思い出し、解けなかった問題は後日もう一度。Jevのキーがなくても、ルールで課題を選べます。

**[アプリを開く](https://todays-learning-quest.vercel.app/)** · [ローカルで使う](#ローカルで使う) · [構成図](#システム構成)

## 学習の流れ

```mermaid
flowchart LR
    A["分野と問題数を選ぶ"] --> B["課題を1つ解く"]
    B --> C["答えを確認して判定"]
    C --> D["保存して、後日復習"]
```

- **答えを見るだけでは採点しません。** 一問一答は自己判定し、自分で次に進みます。
- **解いた結果が次の復習につながります。** 誤答は翌日、正答は間隔を空けて出題します。
- **IPAの一問一答はオフラインでも解けます。** オンライン時に取り込んだ問題が対象で、未送信の結果は復帰後に送ります。

## 収録教材

| 分野 | 内容 |
| --- | --- |
| IPA | ネットワークスペシャリスト（NW）300問分、応用情報・支援士の一問一答1,050問、支援士記述45問、基本情報の練習200問 |
| クラウド | AWS 4コース・Google Cloud 8コース、各200問 |
| AI | Claude CCDV-F 200問、G検定150問 |

NWは2021〜2025年のIPA原本を掲載。午前は公式正解、午後は設問別の自己採点です。その他の一問一答は練習用で、支援士の記述式はIPA公式PDFにリンクします。[資格別コース](docs/cloud-courses.md) · [NW教材の詳細](docs/network-exam-learning.md)

## ローカルで使う

[`.nvmrc`](.nvmrc) のNode.jsを使います。ログインもAPIキーも不要です。

```bash
git clone https://github.com/moruku36/jev-learning-quest.git
cd jev-learning-quest
npm start
```

[http://127.0.0.1:3000](http://127.0.0.1:3000) を開きます。クラウド版はGitHubログインと許可リストが必要です。[クラウドの導入手順と設定](docs/deployment.md)

## システム構成

![クラウド版とローカル版の構成。ブラウザからアプリに接続し、クラウドはSupabase、ローカルはJSONに保存する](docs/diagrams/system-architecture.svg)

クラウドは **Vercel＋Supabase**、ローカルは **Node.js＋JSON**。教材・クエストの処理は共通で、認証と保存先だけが変わります。外部AIを使うときはサーバーから呼び出します。[データの流れと設計詳細](docs/architecture.md)

## 開発と検証

`npm install --no-audit --no-fund` の後、`npm run check` と `npm test` を実行。出題インデックスの順序は [Leanで検証](verification/README.md)しています。

[画面・復習の仕様](docs/memorization-ui.md) · [ドキュメント一覧](docs/README.md)
