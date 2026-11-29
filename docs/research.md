# 調査と採用方式

確認日：2026年11月29日。最後のユーザー指定を反映し、友達も全操作ができる共同編集方式、目的地情報は駅名・駅番号・メトロの乗入路線・所在地だけとする。

## 駅データ

東京メトロ公式の[路線・駅の情報](https://www.tokyometro.jp/station/index.html)、[営業状況](https://www.tokyometro.jp/corporate/enterprise/passenger_rail/transportation/lines/index.html)、各路線・各駅ページを照合した。

| 路線 | 路線内駅数 | 公式ページ |
|---|---:|---|
| 銀座線 | 19 | https://www.tokyometro.jp/station/line_ginza/index.html |
| 丸ノ内線 | 28 | https://www.tokyometro.jp/station/line_marunouchi/index.html |
| 日比谷線 | 22 | https://www.tokyometro.jp/station/line_hibiya/index.html |
| 東西線 | 23 | https://www.tokyometro.jp/station/line_tozai/index.html |
| 千代田線 | 20 | https://www.tokyometro.jp/station/line_chiyoda/index.html |
| 有楽町線 | 24 | https://www.tokyometro.jp/station/line_yurakucho/index.html |
| 半蔵門線 | 14 | https://www.tokyometro.jp/station/line_hanzomon/index.html |
| 南北線 | 19 | https://www.tokyometro.jp/station/line_namboku/index.html |
| 副都心線 | 16 | https://www.tokyometro.jp/station/line_fukutoshin/index.html |

公式の180駅という営業上の集計と、本ゲームの「同じ駅名は1駅」の抽選単位は異なる。同名を統合すると**144駅**となる。赤坂見附と永田町、溜池山王と国会議事堂前など異名の連絡駅は、公式の各駅ページが別にあるため、抽選では別の駅として残す。改札外連絡駅も同様。有楽町線・南北線の将来の延伸駅は含めない。

駅番号は現行の**Mb03/Mb04/Mb05**を使用する（路線ページの画像代替テキストに旧m表記が残るが、各駅ページの現行表記を優先）。所在地は144の各駅ページから取得。駅事務室の電話番号は取り除き、異なる所在地が複数ある駅は両方を保持。乗入路線はこのゲームで利用可能なメトロの9路線だけを表示する。

## 経路方式の比較

| 方式 | 無料運用と制約 | 正確性・メトロ限定 | 採用判断 |
|---|---|---|---|
| 駅すぱあとAPI | フリープランは経路結果URLを返す方式。構造化経路探索はプランに依存 | ダイヤ情報に強いが、外部画面とAPI契約の条件に依存 | 今回は採用せず |
| ODPTの交通データからダイヤ経路探索 | 登録・APIキーと各データの条件確認が必要 | 路線・駅・列車データを供給するもので、メトロ限定の経路計算や接続判断は別途必要 | 将来の精度向上候補 |
| 公式の駅・線路・乗換だけの独自計算 | 実行時の経路API不要、GitHub Pagesで無料 | 他社線をグラフに入れないため混入を防止。時刻表最速は保証せず、概算最短を計算 | **採用** |

根拠：[駅すぱあと料金・プラン](https://api-info.ekispert.com/plan/)、[フリープランFAQ](https://docs.ekispert.com/v1/le/faq/)、[ODPT開発者サイト](https://developer.odpt.org/)。

グラフの節点は「駅＋列車系統＋乗車中かどうか」。乗車、徒歩乗換、乗車時の仮待ち時間を別に計算し、Dijkstra法で概算所要時間が最小の経路を選ぶ。同時間なら列車の乗換が少ない方を優先。抽選と経路計算は独立し、失敗時に目的地を変更しない。快速の通過による誤降車を避けるため、全て各駅停車を案内する。

### 乗換接続

[公式のりかえ時間の注意事項](https://www.tokyometro.jp/ticket/guide/transfertime/index.html)と各路線のメトロ乗換表示に基づく。改札外連絡は上野、三越前、上野広小路〜仲御徒町、人形町〜水天宮前、築地〜新富町、銀座〜銀座一丁目、虎ノ門〜虎ノ門ヒルズ、日比谷〜有楽町、淡路町〜新御茶ノ水などを明示。飯田橋の東西線と有楽町線・南北線、渋谷の銀座線と副都心線も明示。大手町・池袋・新宿三丁目は改札内で移動できる経路を選ぶ前提でその旨を表示する。

改札外連絡だけで目的地に着く場合は「徒歩で連絡」とし、架空の列車待ち時間や乗換回数を加えない。都営線の線路やJR区間は持たない。淡路町〜新御茶ノ水などで共用の連絡通路を歩くことと、都営の列車に乗ることは分離する。

### 時間の限界

公式時刻表を取得していない。各駅間の走行・停車時間の目安と、徒歩乗換の目安を設定し、乗車ごとに待ち時間3分を仮定する。列車の接続待ち、実ダイヤ、快速・急行、工事、運休・遅延、終電を反映しない。「約」「概算」「実際の時刻表ではありません」を表示する。丸ノ内線方南町直通、千代田線北綾瀬直通は該当行先の列車を利用する案内とする。

## リアルタイム共有の比較

| 方式 | 料金・運用 | 今回との適合 |
|---|---|---|
| Firebase Realtime Database + 匿名認証 | Spark無料枠は同時接続100、保存1GB、ダウンロード10GB/月（確認時点）。クレジットカード不要 | SDKの購読・トランザクション・サーバー側認可で小規模共同ゲームを実装しやすい。**採用** |
| Supabase Realtime + RLS | 無料プランあり。無料プロジェクトは1週間非稼働で停止する条件あり（確認時点） | 実現可能だが、時々使うゲームの再開時に停止解除が必要になる場合がある |

根拠：[Firebase料金表](https://firebase.google.com/pricing)、[匿名認証](https://firebase.google.com/docs/auth/web/anonymous-auth)、[DBの読書き・トランザクション](https://firebase.google.com/docs/database/web/read-and-write)、[セキュリティルール](https://firebase.google.com/docs/database/security/rules-conditions)、[Supabase料金表](https://supabase.com/pricing)。

32桁のランダムルームIDと48桁のランダム招待キー。共有URLのフラグメントに保存し、HTTPのURLパスやクエリに招待キーを載せない。Firebase Web設定は公開用であり、Admin用の秘密鍵は不要。参加者は匿名認証し、本人のUIDに対して正しいキーでのみメンバー登録できる。ルームは登録メンバーだけが読書きでき、一覧の取得は不可。権限制御は画面だけでなくRealtime Database Rulesで実施する。

共同編集に変更されたため、ホストと閲覧者の権限差は設けない。全参加者が抽選、現在地変更、見送り、リセットを実行できる。同時操作はrevisionを使ったトランザクションで競合を検出。先に確定した1件だけを採用し、負けた操作は最新画面の確認を促す。抽選する駅はトランザクションの前に1度だけ決め、SDKが再試行しても選び直さない。乱数の公平性は通常クライアントでの実装保証で、招待済みの悪意ある参加者によるコード改変を防ぐサーバー抽選ではない。

## 検証範囲

依存なしのNodeテストで駅データ・経路・抽選・状態遷移・ルールの認可式を検証する。実Firebaseのルール評価・匿名認証・2台間同期は、Firebase設定後に実エミュレータテストまたは実機2台で確認する。実エミュレータ用テストとGitHub Actionsを同梱。ローカルのルール式評価と実エミュレータを混同しない。
