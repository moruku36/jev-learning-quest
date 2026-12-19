# Performance and verification / 軽量化と検証

- **Home:** 不要な教材一覧と登録済み項目の先読みを外し、初回表示で `/api/content` と `/api/registered-items` を呼びません。教材・復習・NW演習で必要になれば取得します。IPAのオフライン用問題の準備は引き続き行います。
- **API:** 教材の試験・試験群・分野別インデックスを一度だけ組み立て、同じ順序で参照します。ユーザーの学習進捗や採点結果はインデックスに入りません。

```bash
lean --version   # Lean 4.19.0
lean verification/QuizIndex.lean
npm test
```

Leanは、各バケットに順番どおりに追加すると元の一覧の安定フィルターと一致すること、試験と分野の絞り込みの同値性、先頭からN件を取っても順序が一致することをリストモデル上で証明します。JavaScript、ネットワーク、保存処理を形式証明したものではありません。

実装側では [test_quiz_index.js](../test_quiz_index.js) が同梱教材の全対象と照合し、[test_learning_ui.js](../test_learning_ui.js) がブラウザの初回リクエスト、再訪、オフライン用問題の準備を検証します。[test_run_transitions.js](../test_run_transitions.js) は教材一覧を開かずに始めたNW演習の「次へ」と、遅い応答で画面が戻らないことを確認します。

The Lean model proves order-preserving selection; the Node and browser tests check that the production JavaScript follows that contract. No claim is made about formal verification of the app as a whole.

## Local comparison / ローカル比較

同梱4,000カードと同じ進捗サンプルを使い、教材API相当の15集計について、全件フィルターと順序付きインデックスを比較しました。カード走査は **60,000 → 3,850件**。Mac・Node 26.13.0で、220回 × 7バッチの中央値は **0.338 → 0.157 ms**／15集計でした（同じプロセスの処理時間で、通信や画面表示を含みません）。変更前後を同じ乱数で回した220デッキは、出題順と選択肢まで一致しました。
