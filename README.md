## ルート

| パス | 内容 |
|------|------|
| `/` | 質問リンク作成（`?create=1` で自動作成） |
| `/history` | 送信履歴（この端末で作った質問） |
| `/q/:id` | 相手が答えるページ（端末ごとに独立した回答） |
| `/watch/:id` | 集計・確認ページ |
| `/s/:questionId` | 結果シェアページ（OGP対応、`?r=` で個別回答） |
| `/demo` | 保存なしのお試し |

## データの保存（Firestore）

- **本番**: Firestore の `questions` コレクションに「1質問 = 1ドキュメント」で保存。回答は `responses[responseId]` に追記のみ（トランザクションで同時回答でも上書きしない）。
- **ローカル**: Firebase の設定が無ければ自動で `data/questions/*.json` に保存（従来どおり）。
- **保存期間**: 最後に動きがあってから **7日**（`server/store.js` の `TTL_DAYS`）。期限切れはアプリ側で「期限切れ」と表示し、Firestore の TTL ポリシーで実データも自動削除。
- **登録なし・自分用リンク**: 作成時に合言葉（ownerKey）を発行し、サーバーにはハッシュだけ保存。結果を見る・ラベルを変えるには `/watch/:id?k=合言葉` か、作成した端末の履歴が必要。回答者が `/watch/:id` に書き換えても見られない。
- **送信履歴**: 作成者端末の localStorage（ID と合言葉）。別端末では自分用リンクを開くと履歴に追加される。

## Firebase のセットアップ

1. [Firebase コンソール](https://console.firebase.google.com/) でプロジェクトを作成（Spark＝無料プランのままで OK）
2. 「Firestore Database」→ データベースを作成（本番モード、ロケーションは `asia-northeast1` など）
   - ブラウザから直接は触らないので、セキュリティルールは初期状態（全拒否）のままで OK
3. 「プロジェクトの設定」→「サービスアカウント」→「新しい秘密鍵を生成」で JSON をダウンロード
4. Render のダッシュボード → Environment に `FIREBASE_SERVICE_ACCOUNT` を追加し、JSON の中身をまるごと貼り付け（1行の base64 でも可）
5. （任意・おすすめ）Google Cloud コンソール → Firestore →「TTL」で、コレクション `questions`・フィールド `expireAt` のポリシーを作成。期限切れドキュメントが自動で消えます

ローカルで本番DBにつなぐ場合:

```bash
FIREBASE_SERVICE_ACCOUNT="$(cat path/to/serviceAccount.json)" npm run dev
```

## シェア

回答後・確認ページから「結果をシェア」できます。カードには **YES/NO とアプリ名だけ** が含まれ、個人を特定する情報は入りません。

- モバイル: Web Share API（画像＋リンク）
- X / LINE ボタン、リンクコピー
- `/s/:questionId` を貼ると OGP 画像がプレビュー表示されます
