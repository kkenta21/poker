# Poker

React + Vite + TypeScript で作る、友達とオンラインポーカーを遊ぶためのWebゲームです。

## 現在の実装

- ログイン画面
- 新規登録画面
- ユーザーアイコン登録
- 初期ランク、初期チップ設定
- ホーム画面
- ゲーム作成画面
- キャッシュゲーム作成画面
- トーナメント作成画面
- ゲーム参加画面
- マッチ待機画面
- フレンド一覧画面
- フレンド追加、申請、承認のプロトタイプ
- ポーカーゲーム画面の初期UI
- Firebase Cloud Firestore によるオンライン同期
- Firebase Hosting 用の無料運用設定

Firebaseの環境変数が未設定の場合は、`localStorage` を使ったローカルモードで動きます。

## 無料運用

想定利用者が最大10人程度なら、Firebaseの Spark プランで運用する前提です。
課金事故を避けるため、Firebaseプロジェクトは Spark プランのまま使ってください。

1. Firebase Consoleでプロジェクトを作成
2. Webアプリを追加してFirebase configを取得
3. Cloud Firestoreを作成
4. `.env.example` を参考に `.env` を作成

```bash
cp .env.example .env
```

5. `.env` にFirebase configを設定

```bash
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
```

6. デプロイ

```bash
npm run deploy
```

現在は簡易プロトタイプのため、Firestoreの `pokerRooms/main` という1ドキュメントに同期データをまとめています。
ユーザーアイコンはFirestoreの1ドキュメント制限に近づかないよう、登録時に小さいJPEGへ縮小されます。

## 開発

```bash
npm install
npm run dev
```

## ビルド

```bash
npm run build
```
