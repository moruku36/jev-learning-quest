// 日本語のオリジナル一問一答。公開ガイドの領域に対応し、実試験の問題は使用しない。
const G = 'https://services.google.com/fh/files/misc/';
const notice = '公開試験ガイドに沿ったオリジナルの知識確認です。Google Cloud の公式問題や、実試験を再現した模擬試験ではありません。';

function course({id, name, level, guide, domains, questions}) {
  return {
    id, exam: `gcp-${id}`, level, name, shortName: name, examCode: name,
    guideUrl: G + guide, checkedAt: '2026-12-03', notice,
    domains: domains.map(([name, weight], i) => ({id: `d${i+1}`, name, weight})),
    rows: questions.map(([domain, question, answer, wrong1, wrong2, wrong3, explanation]) =>
      [`d${domain}`, 'review', domains[domain-1][0], question, answer, explanation,
        undefined, [wrong1, wrong2, wrong3]])
  };
}

module.exports = [
  course({
    id: 'pcse', name: 'Professional Cloud Security Engineer', level: 'セキュリティ設計・上級',
    guide: 'professional_cloud_security_engineer_exam_guide_english.pdf',
    domains: [
      ['アクセスの構成', 25], ['ネットワーク境界の保護', 22], ['データの保護', 23],
      ['セキュリティ運用の管理', 19], ['コンプライアンス対応', 11]
    ],
    questions: require('./professional-security.json')
  }),
  course({
    id: 'psoe', name: 'Professional Security Operations Engineer', level: 'セキュリティ運用・上級',
    guide: 'professional_security_operations_engineer_exam_guide_english.pdf',
    domains: [
      ['プラットフォームの運用', 13], ['データ管理', 20], ['脅威ハンティング', 18],
      ['検知エンジニアリング', 20], ['インシデント対応', 18], ['可観測性', 11]
    ],
    questions: require('./professional-secops.json')
  }),
  course({
    id: 'pmle', name: 'Professional Machine Learning Engineer', level: '機械学習・上級',
    guide: 'professional_machine_learning_engineer_exam_guide_english_new.pdf',
    domains: [
      ['ローコード AI ソリューションの設計', 13], ['データとモデルの共同管理', 16], ['試作から学習までの拡張', 21],
      ['モデルの配信とスケーリング', 20], ['ML パイプラインの自動化とオーケストレーション', 18], ['AI ソリューションの監視', 13]
    ],
    questions: require('./professional-ml.json')
  })
];
