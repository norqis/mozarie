# 自動テストの対応

追加読込後の対象画像は、SD-039.1・SD-147.1 の `test_candidate_publication.py` で追加した `tiles.png` にだけ候補が作られること、SV-011.1 の `filename_only_save_live_browser.cjs` でドロップ後に選択した JPEG を F2 で改名・保存し、先頭の元画像が変わらないことを確認する。

WS-096.1・WS-098 の `workspace/test_project_catalog_lifecycle.py` は、最後の登録画像を外したフォルダーだけを解除し、既存プロジェクトの警告対象から外すことを確認する。非表示画像や未接続の画像が残る取込元は保持する。一覧からの削除と全消去では元ファイルと空のプロジェクトを残し、再登録できる。元画像削除、コピー保存後の削除、解除失敗時の画像と登録の復元、旧版の空の取込元の整理も検証する。`workspace/test_project_details.py` はブラウザーで選択したフォルダーを最後の画像まで識別でき、解除後は詳細と一覧の両方から消えることを実 HTTP で確認する。

WS-123.1 の `settings_import_live_browser_helper.cjs` は実 Chromium でドロップ・画像選択後に別フォルダーをパス指定し、読込完了後の全既存画像の ID と並び、両方のファイルハンドル、同名画像が別 ID で末尾に追加されること、追加画像の取込元と寸法を確認する。WS-098.1 の `test_boundary_catalog_concurrency.py` では境界検出の準備中も一覧消去・フォルダー追加・プロジェクト削除が完了し、追加時は元画像と追加画像の順になることを確認する。

WS-123.1 の `test_http_import_regression.py` は実 HTTP で正常画像と破損画像を含むフォルダーを追加し、既存一覧の末尾に正常画像だけが加わり、破損画像が失敗一覧に出ることを確認する。続いて全件破損のフォルダーを指定しても追加済みの一覧を保持する。

WS-123・WS-125・WS-126・WS-142 の `test_unnamed_folder_reload.py` と `workspace/test_project_catalog_lifecycle.py` は、無名作業への別フォルダー追加で作業ID、既存画像、候補、手描き、履歴を保持することを確認する。破損画像だけのフォルダーや SQLite の画像登録失敗では一覧を変更せず、失敗した取込元も残さない。再起動後は選択したフォルダーだけを読み込み、両方を逆順に再指定しても元の追加順と各画像の編集を復元する。

SV-011.1 の `tests/gallery/test_catalog_reorder_e2e.cjs` はディレクトリ別連番の初期オフ、連番との有効状態の連動、保存準備失敗からの復帰を確認する。実Chromiumで同名の別フォルダー、同じフォルダーを再取得したハンドル、同一ハンドルを区別して送信する。さらに `test_browser_overwrite_restarts_numbering_per_actual_parent` は実HTTPで交互に並んだ画像を上書きし、両フォルダーに 01.png・02.png だけが残り、それぞれの画像バイト列が一致することを確認する。

ED-003.1 はモザイク消しゴムの廃止に伴い検証対象外とした。ED-005・ED-007 は除外ブラシでモザイクを外し、除外消しゴムで下のモザイクを再表示する操作を検証する。ED-105.1 はモザイク・除外・除外消しゴム・境界ブラシの各クリックで、カーソル円の範囲だけが変わり、1回の取り消しで元に戻ることを確認する。

ED-025.1 の `test_editor_direct_observations_e2e.cjs` はモザイク・除外・除外消しゴムで画像外のクリックを検証する。円が重なった画素だけが変わり、完全に外れた場合は履歴も変わらない。角、画像外からのドラッグ、取り消しとやり直し、左右反転した拡大比較表示でも画素を確認する。

WS-099.3・WS-101.2 の `saving/test_renamed_source_recovery_e2e.cjs` は、起動時の保存ACKを実HTTP境界で保留し、その間に同じPJのJPG元画像を再読込しても元ファイル参照を失わないことを実IndexedDB・OPFSで確認する。遅れた初回一覧応答も、後から開いたPJとルートを上書きしない。通常の起動復旧と保存ACK・削除復旧は引き続き実行し、固定待機の延長で競合を隠さない。

ED-116.1・ED-117.1 の `editor/review_history_order_live_browser_helper.cjs` は、実ChromiumのPNG圧縮コールバックを保留した手描き直後に「確認して次へ」または右クリックの確認済み／未確認を選び、実HTTP・SQLiteの履歴が操作順を保つことを確認する。無名作業と名前付きPJのUndo/Redo・再読込、手描き保存失敗時の確認状態・現在画像・描画保持と再試行、確認状態の通信失敗後の復帰を固定する。先行手描きの保存完了前には確認状態を送信しない。

ED-114.1 は個別候補のON/OFF・強制切替でも空の手描き履歴を追加しないことを確認する。先行strokeの実HTTP保存を保留し、その間に個別ON/OFF、個別／一括の枠幅確定、境界候補追加を実行しても候補要求が追い越さず、Undoで後の候補操作だけが戻ることを同じブラウザー試験で固定する。境界候補試験は外部SAM推論のみ固定マスクとし、実GPU・モデル精度を検証したとは扱わない。

全体監査15回目では、候補と手描きの一括ON/OFFを1回のSQLite履歴へまとめた。ED-114.1 の `editor/role_toggle_history_live_browser_helper.cjs` は実HTTP・SQLite・Chromiumを通し、モザイク候補＋手描き、除外候補＋手描き除外＋除外消しゴム、手描きのみ、候補のみのUndo/Redoと再読込を確認する。先行strokeの保存待ち、通信失敗後の保持と再試行、次のstrokeの独立した履歴も確認する。HTTP試験では別タブの手描き更新とSQLite履歴書込み失敗で両状態・版を保持し、メタデータ操作がPNGを書き直さないことを実DB triggerで固定する。

SV-029.1 の `saving/test_animated_source_save.py` は2フレームのPNG/WebPを作り、メタ情報OFF・出力形式の変更でも加工保存を中止して元画像全バイトとworkspaceを保持することを、renderer、実保存worker、ブラウザー保存処理で確認する。無加工コピーと変更なしの上書きは全フレームと元バイトを維持する。静止画のメタ情報削除・形式変更は既存保存試験で継続確認する。

DI-184.1・SV-081.1 は未命名の作業データへブラウザー画像を取り込み、画像を未選択のまま一括コピー後削除を取り消す経路も確認する。同じworkspaceの一覧更新では元ファイルへの接続と上書き・削除の操作可否を保持し、別タブの編集の版を反映して再保存できる。別の未命名workspaceへ切り替わった場合は旧接続を残さず、従来どおり初期化する。

全体監査14回目ではコピー後削除の競合と復旧を修正した。SV-012.1・SV-096.1 は、コピー時の候補・手描き・反転の版を単一／一括保存、receipt、IndexedDB、削除準備・開始・確定・再開まで保持し、保存後の反転を失わないことを実HTTP・SQLite・Chromiumで確認する。反転の版を持たない旧復旧データでも元画像を残す。DI-237.2・DI-239.2 の既存receipt試験は、保存時の反転の版が状態確認・再起動・応答再送で一致することも確認する。

SV-080.1・SV-081.1 の `saving/copy_delete_rollback_live_browser_helper.cjs` は、削除拒否後に別操作で作成された同名ファイルを保持し、復旧情報を残すこと、通常復元では新handle・mtime・sizeを画面とDBへ反映して次の保存が成功することを確認する。復元checkpointのIndexedDB書込み失敗では元ファイルとsnapshotを保持し、再試行で無断上書きしない。project handleの記録失敗、取消応答喪失、ACK応答喪失の後は、再読込で元画像を再書込みせず復旧を完了する。単一／一括保存の復元後は既存の版同期を使い、別タブの確定済み編集を反映する。保存復旧の待機は実応答とWeb Locksの解放を観測する。`test_save_source_snapshot_contract.cjs` の小さい契約試験も、削除済みファイルの不在と復元後のmetadata確定を同じ契約で確認する。

全体監査8回目では、短い手動操作が250msの保存待ちで一つのUndoへ合流する問題を修正した。ED-085.1・ED-086.1 に実HTTP・SQLite・Chromiumの高速連続stroke、PNG encoder保留、保存通信保留の3試験を追加し、各操作の確定時に画素を捕捉して筆跡・消しゴム・手動ON/OFF・全消去を1操作ずつUndo/Redoできること、再読込後も履歴を維持することを確認する。画像記録と通信のqueueを分け、保存中の描画・画像切替と、成功後の非選択draft解放を既存のブラウザー試験で確認する。全消去のDELETEが失敗した場合は消去前のサーバー画素を再表示せず、現在の空画素を保持して再保存後に画像切替できることを ED-114.2 へ追加した。

全体監査7回目では、ネイティブ単一保存のDB確定失敗を既存の保存ジャーナル復旧へ統一した。`saving/test_native_overwrite_recovery.py` は実ファイルとSQLite triggerで同名・改名・JPG変換を試験し、通常失敗時の元画像復元と再保存、外部更新時の全バイト保持・復旧保留・編集と履歴の保持・ジャーナル再接続後の復旧を SV-080.1・SV-081.1 へ追加した。検出設定のブラウザー試験は検出APIの応答完了を待ってサーバー受信内容を照合する。

全体監査6回目では、ブラウザー経由の元画像上書き中に画面が終了した場合の復旧を SV-080.1・SV-081.1 へ追加した。`saving/test_browser_overwrite_recovery.py` の23試験は実HTTP・SQLite・Chromium・IndexedDB・OPFSを通し、単一／一括、同名／名前変更、サーバー確定前／確定後の画面クラッシュを再現する。未確定なら元画像の全バイトと編集・履歴を保持して再保存でき、確定済みなら巻き戻さず新ファイルを残す。復旧用データの書込・読込・削除、元画像復元、復元後メタデータ更新の失敗でも、再試行に必要なデータとtokenを保持する。二つのタブが同時に復旧しても同じ画像を重複復元しない。クラッシュ後に別操作で元画像・改名先を更新した場合は、その新しい画像を上書き・削除せず復旧情報を保持する。元画像が未変更なら復旧の再書込を省き、保存後情報が未確定なら巻き戻さずbackupを保持する。改名先または旧名が既に消えていても復旧を完了する。保存対象と取込元が一致しないメタデータ更新は拒否し、別画像・確認状態・編集を変更しない。実GPU・Windowsダイアログ・実ファイルシステム権限そのものを検証したとは扱わない。

`test_active_save_recovery_e2e.cjs` は復旧にも設定済みの保存並列数を適用し、待機中の応答があっても他画像を処理し、通信失敗したtokenだけを残し、警告と失敗結果を返すこと、再試行成功後に成功結果へ戻ることを確認する。取消し・確認応答の通信失敗でも復旧未完了の警告を優先し、tokenを保持する。WS-101.1 の再起動試験はサーバーが返した取込元IDで再接続し、画像・手描き・履歴を維持したまま次の保存まで成功することを確認する。

全体監査5回目では WS-101.1 に次を追加した。`jobs/test_multi_source_jobs.py` は再開した複数native-folderの画像をそれぞれ単一・一括保存の準備へ渡し、実検出ジョブ・候補公開・一括コピー保存まで通す。外部推論だけを固定マスクに置き換え、全出力の画素と原本保持を確認する。`BrowserSourceReopenTests.test_reconnecting_in_the_same_session_keeps_edits_and_only_one_staged_image` は、file/directory sourceの同一session内での再接続を繰り返し、画像ID・候補・手描き・履歴・編集名を保ち、一時画像を1枚だけ残す。再接続失敗時も旧画像と編集を保持し、通常addの同名拒否は維持する。

SD-039.1・SD-147.1 は `detection/test_tile_merge.py` と `CandidatePublicationTests.test_equal_score_auxiliary_tiles_publish_separate_candidates_and_the_best_duplicate` で、同class・同scoreの離れた候補の後ろに重複候補が来ても、実検出ジョブが完了することを確認する。非重複候補の順序、source優先度、同順位での既存候補保持、複数候補をまたぐ重複、最終公開マスクの全画素を照合する。外部推論だけを固定出力へ置き換え、実モデルの精度確認とは扱わない。

全体監査4回目では、手描き画像とその版を同じ取得応答で渡し、一覧の更新だけで未更新の画素へ新しい版を付けないことを確認した。

ブラウザー保存と全体flushの既存fixtureも、直接設定する下書きへ取得済みの版を対で設定する。保存処理や失敗境界の判定は製品実装を使う。

| 契約 | 追加した観測とテスト |
| --- | --- |
| WS-100.5 | `manual_snapshot_live_browser_helper.cjs` を `LiveEditorGestureBrowserTests` の選択・名前変更・一覧同期・画像追加・他画像削除の5試験から実行する。別タブで編集した非選択画像を読み、続けて描いて両方の画素を保存する。PNG取得・デコード失敗では旧画素と版を保持し、再試行する。一覧更新後の旧画素による保存は競合となり、別タブの画素を保持する。 |
| DI-184.1 | `test_return_sync_refreshes_pixels_after_metadata_already_updated_the_catalog` は、一覧の版が先に更新された後でも復帰時に画素を更新し、そのまま編集を保存できることを確認する。 |
| SV-012.1 | `test_single_copy_rejects_stale_canvas_after_catalog_metadata_refresh` と `test_batch_copy_rejects_stale_draft_after_catalog_metadata_refresh` は、名前変更後も実際に保持する画素の版で描画を要求し、古い手描き状態のファイルを生成しない。 |
| ED-085.1 | `MaskBoundsMemoryTests.test_manual_history_decodes_each_changed_png_once_and_keeps_undo_pixels` はPNGの実デコードが変更前後で各1回であることと、追加・削除・変更の戻す／やり直すが画素単位で一致することを確認する。 |
| ED-114.2 | `LiveHttpEndpointTests.test_manual_png_processing_does_not_block_catalog_reads` はPillowの画像デコード境界で待ち合わせ、手描きPNG処理中も実HTTPの一覧取得が完了し、処理後の画素と版が確定することを確認する。 |

全体監査3回目では、次の実HTTP・SQLite・Chromiumの観測を既存契約へ追加した。手動確認項目は追加しない。

| 契約 | 追加した観測とテスト |
| --- | --- |
| WS-100.5、ED-085.1、ED-086.1 | `manual_sync_live_browser_helper.cjs` を `LiveEditorGestureBrowserTests.test_peer_manual_sync_conflicts_and_last_stroke_undo_use_real_workspace` から実行。別タブの手描き画素を復帰時に表示し、非選択画像の未保存の編集は競合時に保持する。最後の手描き全消去を戻すと全筆跡が戻り、やり直すと空になる。 |
| ED-085.1 | `LiveHttpEndpointTests.test_manual_revision_conflicts_keep_pixels_and_empty_delete_is_undoable` は通常保存・ストリーム確定・削除・履歴復元の版と画素を確認。履歴INSERT失敗では画素と版が共に戻る。 |
| SV-012.1、SV-096.1 | `test_copy_delete_rejects_new_edits_before_commit_and_browser_delete_claim`、`test_render_rejects_a_dialog_draft_from_before_peer_manual_edit` は描画前・描画後・削除予約後の編集を保持する。`test_browser_copy_delete_recovery_keeps_edits_made_after_the_copy` はIndexedDBに残したコピー時の版を再開時にも使い、元画像を削除しない。 |
| SV-070.2 | `test_parallel_copy_delete_completes_every_real_file_and_workspace_row` と `test_parallel_browser_copy_delete_keeps_surviving_save_tokens` は2要求が同時に確定へ到達するまでHTTP境界で待ち合わせ、ネイティブ元画像とOPFS元画像の両方で全出力・全削除を確認する。 |
| WS-137.1 | `LiveHttpEndpointTests.test_concurrent_first_uploads_share_one_session_and_close_its_handle` は初回並列転送の一時領域とロックハンドルを共有し、終了時に閉じることを確認する。 |

ED-132.3 は画像一覧の右クリックメニューを閉じた後のフォーカス・選択・スクロール維持と、キーボード起動時の復帰先を実Chromiumで確認する。

履歴分岐のマスクURLは `LiveHttpEndpointTests.test_history_branch_uses_fresh_mask_urls_and_keeps_manual_revision_current` で、枠変更→元に戻す→別の枠変更→元に戻す・やり直すを実HTTPへ送り、画素とURLの対応、手描きrevisionの一致、復元失敗後の旧マスク取得と次編集を確認する。内容の復元と表示用revisionを区別し、対象外画像のrevisionは変えない。

上書き後のキャッシュは `LiveHttpEndpointTests.test_overwritten_same_stat_image_has_fresh_asset_urls_after_reopen_and_restart` で、更新時刻・ファイルサイズが同じでも変更前の画像URLを再利用しないこと、再開・再起動後の画素、サムネイル生成と一覧削除時の清掃を確認する。

WS-101.1 は `workspace/test_browser_source_reopen.py` と実Chromiumの `workspace/test_browser_source_reopen_e2e.cjs` で、未命名のファイル・フォルダー読込から命名・再開までの全画像と履歴保持、旧ソース識別子の分裂、同名で内容が異なるファイルのハンドル対応、権限不足時の復元対象、再開を繰り返してもIDB行が増えないことを確認する。元のソース行や画像IDを統合・削除しない。

DI-184.1 の復帰同期は一覧世代を変えずに確認済み・非表示・反転を変更する。現在のキャンバスと未保存の下書きを維持し、画像・候補の版だけが変わった場合は未保存中の旧版を保ち、編集がないときに画素・マスクを再取得して表示倍率と位置を保持する。画像・マスクの取得失敗では旧画像と下書きを保持し、同期が重なっても最新の一覧レコードへ旧版を戻して次回の取得を可能にする。

元画像削除は一時退避直後の進捗記録と復元記録をSQLite triggerで失敗させ、元パス・候補を保持したまま同tokenの再試行と再起動ができることを確認する。ブラウザー側は実Web LocksとIndexedDBで、実行中の削除を同タブ・別タブの復旧が取り消さず、タブを閉じた後に復旧できることを確認する。

FE-079.1 は四隅の色が異なる画像を実HTTPで取得し、上下・左右反転後のサムネイルを初回生成・キャッシュ再利用の両方で確認する。サーバーは元ファイルの向きを保持し、既存の画面試験で中央画像とサムネイルに同じ反転が一度だけ適用されることを確認する。

保存画像の生成はコピー・上書き双方で再試行も失敗させ、予約の取消しと復旧用tokenの削除を `test_browser_save_runtime.cjs` で確認する。ギャラリーの順序試験は実際に編集画面と画像一覧を切り替え、表示中のカードを照合する。

`tests/saving/test_active_save_recovery_e2e.cjs` は同じブラウザーの2タブで単一・一括保存を動かし、自タブと別タブの復旧が進行中の予約を取り消さないこと、保存同士の並列性、タブ終了後の取消し、復旧通信が遅くても新保存を妨げないことを確認する。実Web Locksを使用し、タイムアウトやheartbeatによる所有判定は追加しない。

一覧切替のキャッシュ解放失敗では `test_project_native_relink_http.py` の既存試験でDB・表示・履歴の巻戻しを照合し、境界生成との同時操作試験と合わせて確認する。モデルダウンロードの起動失敗後の再試行は、通信応答だけをfixtureへ置き換え、実際の取得・検証・保存まで通す。

`tests/saving/test_renamed_source_recovery_e2e.cjs` は実際のIndexedDBとOPFSを使い、名前変更上書きのサーバー確定直後にタブを閉じる。単一・一括保存、通常再読込・プロジェクトの元画像再読込、ブラウザーとDBで異なるsource ID、clientKeyがない旧行、親フォルダー保持を検証する。確定拒否時は新ファイルとpending行だけを戻し、IndexedDB書込み失敗時はサーバー確定しない。

ネイティブ一括上書きの確定失敗は `test_browser_save_runtime.cjs` で、拒否・未確定・結果不明・確定済みの4状態を分ける。拒否と未確定だけ予約を取消し、結果不明は復旧可能なまま残し、確定済みは成功として扱う。いずれも保存中のUI状態を解除する。

FE-084.1 の色キー透過PNG試験はRGB/Lの検出入力も確認し、透明画素を黒へ置換して候補・除外マスクを可視領域へ制限する。追加の除外マスクだけを処理する際は処理済みの候補マスクを再利用し、元のマスクを変えない。SD-069.1 はOSのスレッド起動失敗を注入し、ダウンロード開始前の状態へ戻り、その後の再試行が完了することを確認する。

`tests/workspace/test_boundary_catalog_concurrency.py` は境界生成のモデル準備と一覧クリア・フォルダー切替・プロジェクト削除を2スレッドで重ね、状態通知とキャッシュ解放が相互待ちにならず、元ファイルを保持することを確認する。実モデルの読込直前で停止し、GPUは使用しない。

DI-185.2 の `test_data_integrity_catalog_contracts_e2e.cjs` は、編集中の画像の寸法変更を一覧に反映すると保存が無効になり、並べ替え後も無効のままで、別の正常な画像を選ぶと保存できることを確認する。

SV-058.1 の `test_data_integrity_catalog_contracts_e2e.cjs` はフォルダーで絞ってShiftで範囲選択し、検索してSpaceで解除する。フォルダーの選択肢を作り直さず、選択表示・件数・フォーカスと操作ボタンの状態が一致することを確認する。

SV-058.1 の2万画像性能試験は、一覧・編集画面を往復する各回でウィンドウサイズ変更と確認状態の再描画を行う。非表示側のカード数が0を保ち、表示側の仮想化と画像キャッシュの制限が維持されることを確認する。

`tests/verification-contracts.<domain>.json` を確認項目の唯一の参照元とします。手動チェックリストは廃止しました。各観測は次のいずれかへ分類します。

| 状態 | 意味 |
| --- | --- |
| `automated` | 同じ利用者観測を決定的に再現する。収集・実行・成功を照合するテストIDを記録する。 |
| `retired` | 自動化不能な実環境観測や検証方針から除外した観測。元IDと観測内容を保ち、個別の `retirementReason` を記録する。自動検証済みとは扱わない。 |

## 現在の内訳

| 分野 | 自動 | 手動 | 対象外 | 合計 |
| --- | ---: | ---: | ---: | ---: |
| 起動・読み込み・一覧・プロジェクト | 217 | 0 | 22 | 239 |
| 描画・境界・候補・表示・履歴 | 180 | 0 | 3 | 183 |
| 検出・モデル・設定・ショートカット | 206 | 0 | 18 | 224 |
| 保存・書き出し・異常時・リリース | 125 | 0 | 16 | 141 |
| 通信・対象の組合せ・プロジェクトデータ | 474 | 0 | 5 | 479 |
| 画像反転・保存形式・メタ情報 | 150 | 0 | 3 | 153 |
| **合計** | **1,352** | **0** | **67** | **1,419** |

件数は契約JSONの `observations[].status` から集計した値です。変更時はこの表も同じコミットで更新します。

ブラシの円外保持と候補枠プレビューの取消は `test_editor_brush_padding_e2e.cjs` で、合成画像・実ポインタードラッグ・実Worker出力・保存用PNG・Undoを画素単位で照合する。候補枠の長押しは押下中の複数回の輪郭更新、最新値の確定、失敗時の復元、操作中断時の停止を自動確認する。ブラシ径1〜300pxとShiftホイールの上下限は `test_editor_basic_tools_e2e.cjs` で表示・カーソル・値を確認する。

ED-001 の重ね塗りは `test_editor_basic_tools_e2e.cjs` で点滅を切り、自動候補を横切る同じ線を5回描く。ブラシの境界・内部・既存のモザイク・範囲外で、合成マスクの不透明度、モザイク処理後の画素、通常プレビューの色が初回から変わらないことを確認する。

`test_editor_gesture_live_browser.py` は実ブラウザーのクリック・ドラッグを実HTTP、SQLite履歴、PNG保存まで通し、候補枠取消、モザイク・除外・除外消しゴムの手描き操作、Undo・Redo、PJ再開直後の再編集とUndo、元画像不変を画素単位で照合する。

ED-114.2 の `test_incremental_stroke_decodes_only_active_layers_and_changed_history` は実HTTPで手描き3層のうち1層だけを更新し、PNG復号が履歴分を含め5回以内に収まること、未変更層の保持、不正PNGの拒否と取り消し後の画素復元を検証する。

ED-114.2 の画像間の手描き・履歴保持は `editor/test_draft_transition_e2e.cjs` でも確認する。実ChromiumのPNG変換を保留して画像を往復・連続選択し、変換完了まで元画像を維持して最後の選択だけを表示する。変換失敗時は選択・画素を保ち、追加・除外・除外消去の変更領域と履歴基底を再試行へ引き継ぎ、再選択後の画素とUndo・Redoを照合する。履歴を持たないAPI応答には空の履歴を捏造せず、3層PNGをローカル履歴の基底にする。通常の無名・名前付き作業はともに永続履歴を使い、`test_editor_gesture_live_browser.py` で実HTTP・SQLiteを通した連続選択、3層の初回表示、初編集のUndo・Redo、ページ再読込後の画素保持を確認する。

WS-039.1 の一覧絞り込みメニューは `test_workspace_contract_browser.cjs` で、420×760 px の表示域でもボタン直下に開き、横にはみ出さないことを確認する。

4K画像の描画は `test_mosaic_4k_e2e.cjs` で確認する。候補と除外を重ねた状態のブラシ描画、変更領域だけの読み取り、近傍タイルだけの取消用保持、取消後の画素と状態の復元を実Chromiumで検証し、ED-106.1 に対応させる。8候補の適用範囲を点滅させ、初回描画後の短いブラシ移動で、1フレームに再描画する面積の合計が表示領域全体を下回ることを確認する。物理CPU・RAMの継続測定である ED-106.2 は対象外のまま区別する。

`test_editor_direct_observations_e2e.cjs` の ED-093〜096・ED-114 は製品の下書き保存処理を通し、Undo・Redoと画像往復後の画素・候補状態・画像解放を確認する。ED-106 の描画中コピー数の確認も維持する。`test_editor_canvas_geometry_runtime.cjs` は製品のcatalog世代判定を読み込んで画像選択の成功・失敗を確認する。

SV-095.2 は `saving/test_dropped_source_folder_e2e.cjs` で、単一保存後に一覧から外しても同じ元フォルダーを再利用し、別のフォルダーでのみ再選択して同名の別画像を保護することを確認する。`test_browser_save_runtime.cjs` では権限失効時と複数フォルダーが混在する一括保存で、未解決の画像だけに選択画面を1回開くことを確認する。

SV-092.1、SV-093.1、SV-093.2 は `gallery/test_gallery_save_filters_e2e.cjs` で単一・一括の上書き保存後に一覧削除の応答を保留し、削除予定の画像の更新版サムネイルを要求しないことを確認する。削除失敗時は保存済みの画像を一覧に残し、最新のサムネイルと削除失敗の案内を表示する。

SV-072.1、DI-071.1、DI-072.1 の画像所有は `test_resources.cjs` と `resources/test_browser_resource_lifecycle.cjs` で確認する。画像未選択・ホバーなしでは全画像Bitmapと候補Bitmapを解放し、ホバー中だけ対象の1枚を保持する。選択解除、保存後の一覧更新、失効の各経路で旧Bitmapを閉じ、再選択後の描画も実Chromiumで確認する。

## 自動化と対象外の境界

実GPU・配布モデル・OS所有のダイアログ・実UNCや物理ドライブ障害・実メモリ枯渇・主観的な操作感は、自動で同じ観測を保証できない残りだけを対象外としました。アプリが受け取る許可・拒否・読込失敗・容量不足などの決定的な処理は自動テストに残します。公開Releaseのタグ・ZIP・版・マージ後SHAは、リリース実施時に公開状態を照合します。

今回残存項目を再点検し、次の決定的な境界を追加・補強しました。

| 元ID | 自動テストで確認する観測 |
| --- | --- |
| SD-012 | 設定を実ファイルへ保存し、StudioStateを終了・再生成して全設定値を復元する。 |
| SD-019 | 各並列数で400件を2回コピー保存し、reserve・render・commitが各対象に1回ずつ行われ、設定値を保持する。ブラウザー元画像への上書きは設定した並列数まで異なるファイルのsnapshotと書き込みを重ね、コピー後削除も全件共通の待ち行列に入れない。同じ取込元の別フォルダーに同名画像が400件あってもhandle同一性の総当たりを行わず全件の書込・commitを完了する。異なる取込元や取込情報不足ではhandle同一性を照会し、同じ元ファイルの別handle、同じ親フォルダーの改名先重複、別画像の元ファイル名との衝突は出力前に拒否する。異なる親フォルダーの同名出力は許可し、失敗時は対象ファイルだけ復元する。 |
| WS-129.4 | 小さいPNG・JPEG・WebPでPillow上限超過経路を再現し、警告なしの一覧・画像・サムネイルと回転JPEGの向きを確認する。巨大画像の物理RAM負荷は対象外のまま区別する。 |
| SV-073.2 | 実ChromiumがHTTP応答を読み取り始めた後に画像の版を変更し、応答全体のハッシュ・画像寸法・一時ファイル解放・古い版のエラー表示を確認する。 |
| SV-077.2 | 実ChromiumとOPFSで元画像の読み取りを失敗させ、専用エラーの表示と元画像・コピー・候補・手描き・一覧の保持を確認する。 |
| SV-075.2・SV-087.3 | `tests/saving/test_apply_staging_failures.py` は公開保存ジョブにOSのディレクトリ作成・一時ファイル作成・同期失敗と実SQLiteの登録・stage更新拒否を注入し、専用エラー、一時ファイルと予約の解放、元画像・候補・手描き・履歴の保持、再保存の成功を確認する。コピーのフォルダー構成保持ON/OFFと元画像上書きを対象とする。 |

同ファイルの `test_thumbnail_cleanup_failure_after_commit_keeps_batch_successful` は、保存確定後のサムネイル列挙・削除が失敗しても出力・元画像・履歴を保持し、次画像まで保存を完了することを確認する。予約・一時ファイル・保存記録の後始末も照合する。

SV-087.1 の `test_browser_commit_cleanup_failure_keeps_receipt_and_finishes_other_cleanup` は、ブラウザー保存確定後のサムネイル列挙・削除と一時画像削除が失敗しても、成功記録・出力・一覧を保持し、独立した後処理と画像キャッシュ解放を継続することを確認する。再確定の結果は変わらず、受領確認で残留一時ファイルを回収する。

WS-036.2 は `tests/workspace/test_project_catalog_lifecycle.py` の native/session 各 `catalog_remove_finishes_when_thumbnail_listing_fails` 試験で、一覧削除確定後のサムネイル列挙失敗でも原本を保持し、候補キャッシュ・取り込みコピー・保存準備ファイルを清掃することを確認する。返却一覧とDBを同期し、次の操作を続行できる。

`tests/saving/test_apply_unchanged_source.py` は、無変更の元画像上書きでは内容の再読込と一時出力をせず、元のバイト列・更新日時・履歴を保持することを確認する。開始後に元画像が変更・削除された場合は成功扱いしない。コピー、メタ情報除去、形式変更、改名、反転、マスク適用では要求どおりに保存する。

`tests/saving/test_native_save_transfer.py` は、PC上の元画像への単一・一括上書きで、使わない画像データをブラウザーへ転送せず、保存結果と元画像変更の検知を維持することを実HTTP・Chromium・PNG画素で確認する。無変更時は元画像の再読込や応答用コピーを行わない。変更時の準備ファイルは確定まで保持し、取消・再起動時の回復で清掃する。未受領の保存準備は時間経過だけでは消さない。既定の画像ストリーム、ブラウザー元画像handleへの実書込み、コピー保存先の応答も維持する。

## 資源・進捗・入力操作の回帰境界

DI-071.1・ED-114.2 は `tests/editor/test_draft_residency_e2e.cjs` で、永続保存済み30画像を連続表示した後、現在画像以外のPNGを保持せず、再選択時に同じ画素と候補の有効状態を読み戻すことを確認する。保存中・失敗したメタデータのみの変更と旧方式のローカル履歴は保持し、保存成功後に非選択画像の下書きを解放する。

ED-114.2 の `local brush history restores the full stroke after visiting a smaller image` は、100×80の画像に描画後、12×12の画像を開いて戻り、ローカル履歴から復元した手描きマスクが切替前と一致することを確認する。

通常描画ではプレビュー元の画像寸法で更新範囲を制限し、ローカル履歴の再生では復元先のマスク寸法を使う。ED-085.1 の `tests/test_project_history_browser_e2e.cjs` と WS-038.1 の `tests/test_workspace_contract_browser.cjs` では、プレビュー元が一覧の寸法より小さくても、手描きのプレビュー更新後にモザイク表示がONのままで、履歴操作と一覧への移動を続けられることを確認する。

ED-114.2 の保存失敗後の再操作は、同ブラウザー試験のプロジェクト新規作成ボタンで確認する。手描きON/OFFの保存が繰り返し失敗しても元の編集を保持し、通常の再操作で保存に成功してから切り替え、ページ再読込後も同じ状態を復元する。`tests/test_workspace_runtime.cjs` は、単一画像・全体の保存待ちの両方で、PNG変更を伴わない設定と下書き削除を再送し、成功後の再操作では書き込まないことを確認する。

`tests/core/test_mask_bounds_memory.py` は SD-137.1・SD-147.2・SD-061.3・ED-024.1・WS-120.1 の補助契約として、検出・境界・精液候補・手描き履歴の範囲と画素を保ち、密マスクから画素ごとの巨大な座標配列を作らないことを割当メモリ量で確認する。空・疎・非連続・細長い・符号付き入力、手の交差範囲、SAMの余白込みROI、補正失敗時の検出マスク保持、変更矩形の切り取り後の正確なUndo・Redoも照合する。実モデルの精度は対象外とする。

後段のSAM・色処理のピークが一時的な座標配列を隠すため、共通範囲計算の軸長に比例する割当量と、各経路がその実処理を呼び出すことを分けて検証する。

DI-215.1・DI-215.2 の進捗公開は `tests/jobs/test_progress_publication.py` で、512件を逆順に完了しても画像ごとに全対象を再走査しないことを入力列の訪問数で確認する。公開済みの進捗は後続完了や次のジョブ開始後も変化せず、返却JSONの変更は内部状態へ反映しない。書込みロック保持中の取得は最後の一貫した進捗を返し、検出中の処理済み件数と候補公開件数を区別する。

DI-036.2 は `tests/http/test_project_http_endpoints.py` で、日本語・空白・%・絵文字名の単体PNG出力、UTF-8のダウンロード名、同一接続の再利用、プロジェクト状態の保持を実HTTPで確認する。

ED-020.2・ED-023.1・WS-141.2 は `tests/editor/test_dialog_keyboard_e2e.cjs` で、実ポインターによる矩形作成後の名前変更ダイアログのEnter/Escape、取消ボタンのEnter、キャンバスのEnter/Escape、処理済みEnterの抑止を確認する。ダイアログ入力で背景の輪郭検出を起動せず、キャンバスでは従来の操作を維持する。

`tests/app/test_startup_catalog_and_detection_controls.cjs` の簡易DOM試験も `core.js` のダイアログ・入力対象判定を読み込み、実際の共通関数を通してイベント接続を検証する。

WS-021.1・WS-114.2・WS-116.2 は `tests/import/test_import_cancellation_e2e.cjs` で、画像追加の中断後も確定済み画像と元画像へのアクセスを保持し、未開始ファイルを送信しないことを確認する。世代・セッション交換後の旧アップロード・一覧応答は、新しいプロジェクト・一覧・元画像の参照・状態表示へ反映しない。実ChromiumとOPFSを使い、HTTP応答の順序・成功・失敗だけを境界で制御する。

旧セッションのファイル取得・アップロード失敗は件数や進捗表示を更新せず、閉じた進捗画面を再表示しないことも確認する。

以前の統合で欠けていた設定・検出の13件とフォルダー走査1件のテスト、および2件の補助メソッドを元の実装から復元し、改名されたテストIDも実際の実行IDへ合わせています。

## 検出候補公開の回帰境界

検出候補の公開前の保存処理は `tests/detection/test_candidate_publication.py` の専用一時画像・PNG・SQLite・実ジョブで検証する。モデルの推論結果とファイル書込み・名前変更の故障だけを外部境界で代替し、実GPU・配布モデルの精度は検証対象としない。

| 利用者が確認する挙動 | 自動テスト |
| --- | --- |
| SD-134.2：8×8画像で100pxを指定しても検出を完了し、画像対角の10pxを候補へ反映する。0px・2pxは維持し、設定値・元画像・PNGの元マスクを変えず、SQLiteとUndo/Redoに反映する。 | `CandidatePublicationTests.test_started_detection_clamps_large_padding_and_preserves_saved_setting` |
| 自動検出・境界検出の2個目のPNG書込み途中に失敗すると、完成済みと部分書込みの今回分を除去し、既存候補の実ファイル・SQLite・Redo履歴を保持する。 | `CandidatePublicationTests.test_second_detection_write_discards_complete_and_partial_masks_preserving_history`、`test_second_boundary_write_discards_complete_and_partial_masks_preserving_history` |
| 境界検出の2個目の名前変更に失敗すると、名前変更済みと未変更の今回分を除去し、既存候補と履歴を保持する。 | `CandidatePublicationTests.test_second_boundary_rename_discards_published_and_pending_masks_preserving_history` |
| 自動検出失敗後の一時ファイル削除が拒否されても、他の今回分を除去し、元の書込みエラーと削除失敗を記録する。既存候補と履歴を保持する。 | `CandidatePublicationTests.test_detection_cleanup_failure_logs_without_replacing_original_write_failure` |

PNGのSceneタグ連携は `tests/detection/test_scene_png_metadata.py` で確認する。実PNGの `scene_positive`・`scene_info` をtEXt/zTXtのLatin-1とiTXtのUTF-8（圧縮・非圧縮）から読み、実ジョブの推論要求へ対象を追加する。壊れた任意テキスト・未知の圧縮方式・不正UTF-8はそのチャンクだけ無視し、後続の無効値で直前の有効値や他方のキーを消さない。大文字違い・部分一致・workflowなどの無関係キーは展開せず、精液除外OFFでも展開・連携しない。元PNG、一般画像情報、保存後のテキストチャンクは保持する。推論モデルだけはCPUの外部境界fixtureで代替する。

## 契約の検証

```powershell
node --test tests/test_verification_contracts.cjs
```

この検証は、基準コミット `264f70d` の全確認IDと物理行数をGitから読み直し、契約の重複・欠落、理由のない対象外項目、残存する手動項目や確認文書を検出します。通常実行とCIでは、`automated` が参照するNode・Pythonテストが収集・実行され、失敗・skip・TODOではなく成功したことを実行結果のmanifestで照合します。現在の確認文書が削除済みでも、基準コミットの検証は省略しません。

## 上部ツールのショートカット

追加した操作と設定表示は隔離したChromiumで検証する。実機確認項目は追加しない。

| 利用者が確認する挙動 | 自動テスト |
| --- | --- |
| SD-076.1 全描画ツールの個別キー、Q/Wの左右順・グループ移動・長押し抑止、キャンバスのフォーカス維持。巡回時は境界3種類の選択表示とモザイク・除外の色許容パネルを各ボタンの下で確認し、別ツールへの移動やQからWへの切替で閉じることを検証 | `tests/test_toolbar_shortcuts_e2e.cjs` の `toolbar shortcuts select every drawing mode and cycle each group in visible order` |
| 1/2枚表示・全体表示・反転・モザイク表示・Undo/Redo | 同ファイルの `toolbar view fit flip preview and history shortcuts perform their visible actions` |
| 操作別と全体のOFF、入力中・ダイアログ・処理中・閲覧専用・無効ボタン・画像切替・描画中の抑止 | 同ファイルの `toolbar shortcuts obey per-action global focus modal busy and disabled controls` |
| 全体スイッチのOFFを保存・再読込するとQがツールを切り替えず、ONで再保存すると切り替わる | 同ファイルの `saved global shortcut switch disables and restores real tool keys after reload` |
| キー欄の右側のON/OFFスイッチ、右端揃え・下線・交互背景、Tab移動、変更と再読み込み | 同ファイルの `shortcut switches align after key inputs and preserve remapped disabled bindings after reload` |
| SD-076.1 設定画面でSpaceとShift+Spaceを登録・保存し、再読み込み後にそれぞれ比較表示とモザイクプレビューを操作する。パス入力中は両方とも空白を入力し、表示を変えない | 同ファイルの `Space and Shift+Space survive shortcut registration and reload without capturing text input` |
| 廃止ツールの割当を含む旧設定でもモザイク筆の独自キーを保持し、既存操作の有効状態を維持。新キーの衝突時は未使用キーをOFFで追加し、重複保存を拒否 | `tests.test_config.SettingsTests.test_toolbar_shortcuts_defaults_are_complete_unique_and_round_trip`、`test_toolbar_shortcuts_migrate_without_claiming_custom_keys` |

## 設定・ブラウザー取り込みの回帰境界

保存先のWindowsフォルダー選択は `tests/test_native_folder_picker.py` で、透明な最前面の補助ウィンドウを作らず、所有ウィンドウなしのExplorer形式を1回呼ぶこと、フォルダー選択オプション、初期パス、取消し、結果取得の契約を確認する。製品のC#を実際にコンパイルし、COMの生成・オプション保持・初期フォルダー設定をダイアログ非表示で検証する。`tests.test_server.MozarieTests.test_output_directory_picker_normalizes_existing_absolute_hint_and_releases_lock` と `test_output_directory_picker_cancellation_and_failure_release_lock` は要求ごとのプロセス1回起動と成功・取消し・失敗後のロック解放を確認する。SD-149.2 のブラウザー試験はAPI応答を保留し、ジョブ取得・ボタン更新・重複呼出しでも要求が1回で設定欄の無効状態が続き、取消し後に再試行できることを確認する。OS所有ダイアログの点滅や前面表示は検証対象外であり、点滅の解消を自動検証済みとは扱わない。

一括保存ボタンは `tests/gallery/test_gallery_save_filters_e2e.cjs` の8画像試験で、日本語の「全画像を一括保存」と英語の「Save all images」の実表示、モザイクの有無に関係なく非表示以外の全画像を初期対象とすること、保存側の絞り込みを確認する。`tests.test_i18n_contract.TranslationContractTests.test_batch_save_label_covers_all_images_in_both_languages_and_html_fallback` は日英辞書と日本語HTML初期表示の一致を確認する。

`test_live_drag_handle_overwrites_original_without_parent_picker` は、実HTTP・Chromiumと隔離OPFS上のドラッグ元ファイルで、名前変更なし・元形式の単一／一括上書きを確認する。保存前の名前と形式、親フォルダー選択0回、Windows保存先フォルダー選択API要求0回、通常と800×600表示での保存ボタンと保存先変更ボタンの非重複、クリックとEnterキーでの保存、書込権限要求1回、元ファイルの実バイト更新を照合する。明示的な名前変更をプロジェクトに保存して再読込した場合は、変更名が残り、親フォルダー選択が1回必要になることも確認する。

SD-017.1 の `tests/test_desktop_launcher.py` は、一時フォルダーと実際のHTTPサーバーを使い、専用ウィンドウの正常終了でサーバーが停止し、保守ロックを再取得して再起動できることを確認する。ブラウザー指定・起動失敗時はサーバーを停止せず、更新開始後の停止は更新処理に任せる。

SV-011.1 の `tests/test_import_drop_contract.cjs` は、専用ウィンドウから受け取った親フォルダー内の画像とドロップした画像が同一の場合だけ親を保持し、それ以外では従来のフォルダー選択経路を残すことを確認する。`tests/test_desktop_launcher.py` は通信・コンパイラー・プロセス起動を置換し、検証済みビルドの再利用、favicon.icoの埋め込み指定とアイコン変更時の再ビルド、ハッシュ不一致時の実行拒否、コンパイラー欠落・起動失敗時のブラウザーへの切り替え、`MOZARIE_BROWSER=1` で `server.py` を実行すると専用ウィンドウの準備を省くことを確認する。

SV-011.1 の `tests/test_browser_save_runtime.cjs` は、PNGをJPEGに変換して上書きする際、保存確定後にIndexedDBの上書き記録を再読込すると権限が失われる状況を再現する。ドロップ時のアクセス権を使って再読込を避け、変換後のJPEGだけを残し、サーバーへ保存完了を通知することを確認する。

Windows専用の追加自動試験は `python -m tests.windows_drop_e2e` で実行する。通常のCI収集とは別に、一時プロファイルの実WebView2でJPEGを初回ドロップし、親フォルダーを選び直さずに左右反転してPNGで上書きする。フォームのアイコンとfavicon.icoの同サイズ画像の画素一致、保存前の元ファイル保持、保存後の旧名の消失・PNGの寸法と画素を照合する。Explorerの操作は対象外とする。

SV-011.1 の `test_live_native_drag_overwrites_source_pixels_without_parent_picker` は、専用一時フォルダーの実画像をCDPでドロップし、`getAsFileSystemHandle` とpermission APIを差し替えずに同じ保存操作を実行する。単一／一括上書きと再読込後の参照保持を確認し、保存後の実ファイルをデコードしてPNG形式・寸法・上下左右の反転画素を照合する。headless shellの書込権限は専用ブラウザーのexperimental flagで付与するため、通常Chromeの権限確認UI、ExplorerのOLE・仮想ファイル、Windowsダイアログ自体は検証対象に含めない。

`tests/test_settings_import_regressions.py` と `tests/test_import_drop_contract.cjs` は、SD-011・013・018・149、WS-012・013・137へ対応する。消えた既定保存先と新しい未作成の絶対パスを保った設定保存、相対パス・NULの拒否、初期化、実保存時の拒否、File/handle両経路、端数ミリ秒、失敗後の再取り込みを検証する。実HTTP・SQLiteとChromiumを接続した試験で、設定保存・色許容範囲・全画像検出の要求・ファイル選択・ドロップ・パス入力を操作する。推論要求だけはGPU境界で応答を代替し、設定と取り込みのHTTPは代替しない。

画像ごとの取り込み応答は一覧世代だけを読み、一覧全体は最後の要求で一度取得する。32枚のHTTP試験で全画像の識別情報・mtimeと世代を確認し、画像ごとに一覧全体を作成しないことを固定する。256枚の小PNG・逐次HTTP・通常のSQLite同期によるローカル計測では、旧処理を再現した比較が8.481秒・一覧作成257回、新処理が7.022秒・1回だった。これは当該fixtureの測定値であり、大画像や実ドライブ全般の所要を保証しない。
DI-240.1 は `tests/workspace/test_import_lookup_cost.py` で、100件・10,000件の実SQLiteソースから1件を復元する処理量を計測する。既存件数に比例した全走査をせず、画像ID・非表示・確認済み・反転状態を同じ結果として返すことを確認する。SQL文の本数だけでなく、SQLiteが実行した命令数で回帰を検出する。公開された画像追加処理でも既存一覧の並べ直し・辞書全件コピーを行わないことを、パス読取回数と一時メモリ量で確認する。同じ小文字化キーを持つ別ソースの画像は、単独追加・複数追加とも既存順序と追加順序を保持する。既存の再取込失敗試験で画像・候補・履歴・反転の巻戻しを確認する。
個別の検出設定は、保存・取消し・保存失敗・再読込後の実行値と一括設定の保持を実ブラウザーで確認します。モデル準備の表示は実HTTP・ジョブ処理とCPUのモデル境界fixtureを通し、準備、一時停止、再開、推論、追加モデル準備、完了、失敗、取消しを確認します。表示契約に実GPUや利用者の画像は必要ありません。
確認フラグの編集後保持と一覧専用削除は `test_review_list_removal_e2e.cjs` のブラウザー操作、`test_project_catalog_lifecycle.py` の元画像保持・再起動、`test_workspace.py` の旧履歴復元で確認する。WS-027・WS-029・WS-036 と DI-051〜053・DI-088〜097・DI-255 の契約を対応させ、実機確認項目は追加しない。

元画像の変更検知・同寸法の受け入れ・範囲の拡縮・クリア・PJへの移行でも、確認済み／未確認の両方を維持する。WS-027 のPython契約で再起動と全履歴のUndo/Redoまで確認する。

一般設定の検証・保存は、検出ダイアログの取消し後も保存済みの対象を使うことを確認します。
SD-001.1 は `tests/test_settings_dialog_e2e.cjs` で、画面の高さが900pxと500pxのときに設定の全6タブを切り替え、ショートカット一覧のスクロールとタブ列・フッターの縦位置の維持を確認する。

SD-007.1 は `tests/test_settings_dialog_e2e.cjs` で、設定の「確認」全8項目について、チェックありは「確認する」、なしは「確認しない」と表示され、保存後も選択と表示が一致することを確認する。

SD-148.1・SD-148.2 は `tests/test_server.py` で、全画像の推論後に適用範囲の計算と保存の進捗を順に通知し、保存完了まで完了IDを公開しないことを確認する。SD-148.2 では、適用範囲の計算中に取り消すと検出結果を破棄し、エラーを出さずにキャンセルとして終了することも確認する。`tests/test_detection_progress_ui.cjs` では、N/Nのまま画像名が「適用範囲を計算中」「検出結果と履歴を保存中」「画像一覧を更新中」に切り替わり、一時停止は全段階で無効、取消は計算中のみ可能で保存開始から無効になることを確認する。

除外の強制適用の既定値は、`tests/test_settings_dialog_e2e.cjs` の `exclusion force default persists and controls untouched images` で、OFF保存・再読込後とON再保存後に、それぞれ未編集の画像へ反映されることを確認する。

設定保存・初期化では保存先の存在や書込み可否を検査しない。`test_settings_save_validates_once_without_probing_output_directory` は更新の検証が一度で、既存の原子的書込みだけが一時ファイルを作ることを確認する。`test_settings_reset_removes_override_without_probing_output_directory` は初期化時に保存先への試し書きを行わないことを確認する。実保存とフォルダー選択時の検証は維持する。

コピー保存先が消えた場合は、個別・一括の保存画面で作成確認を出す。取消しでは保存画面・入力・対象を保ち、ブラウザー権限要求・保存準備・設定書込み・作成を始めない。作成を選んだときだけ現在設定された絶対パスを作り、そのまま保存する。既存の使用可能なフォルダーは従来どおり直接保存し、ファイルや利用不能な場所は作成確認を出さず既存のエラーを表示する。新しいパスを直接入力した後にブラウザー元画像の削除を伴う場合、権限要求をユーザー操作内で始めるため、既存フォルダーなら保存の再押下を案内する。`tests/test_missing_output_directory_e2e.cjs` の個別・一括操作、長いパス表示、再表示時の状態更新、ブラウザー権限境界、`tests.test_settings_import_regressions.SettingsImportRegressionTests.test_missing_output_requires_explicit_create_and_uses_current_configured_path` と `test_unusable_output_is_not_reported_as_missing_or_overwritten` が画面・HTTP・ディスク状態を検証する。

FE-084.1 の `image_io/test_mosaic_transparency.py` は最終行の一部だけをモザイクにしたRGB・RGBA・L・LAのPNGを復号し、平均色・透明度・未選択画素を全画面で照合する。

FE-084.1 の色指定透過PNGは `tests/image_io/test_mosaic_transparency.py` で、RGB・グレースケールに実マスクを適用した出力を復号して確認する。メタ情報保持のON/OFF、透明部分を含むブラシ、平均色が元の透明色と一致する場合、再保存を含め、透明度・可視部分の平均色・非選択画素を保持する。保持ONではテキスト・背景色・有効ビット数をPNGのalpha形式に合わせて保持し、OFFでは付加情報を除く。色とalphaの扱いは [PNG仕様](https://www.w3.org/TR/png-3/#11tRNS) に従う。

## 大量画像の保存可否判定

SV-015.1 の保存対象表示は、`tests/saving/test_bulk_save_capabilities.cjs` の `20k bulk save dialog and action locks keep capability lookup linear` でも確認する。実Chromiumで2万件の一覧から全保存画面を開き、対象件数、保存開始中の操作ロック、ローカル画像とブラウザー画像が混在する場合のhandle取得・喪失後の上書き可否を照合する。IDの参照回数を件数に比例する境界で検証し、固定時間待機や実行速度の閾値を使わない。

同ファイルの `bulk save capabilities preserve filesystem browser handle missing and empty targets` は、元形式・PNG・JPEG・WebPの上書き／削除可否、空対象、欠損ID、親フォルダーだけのアクセス情報、一覧の置換を検証する。可否表示ではブラウザー権限を問い合わせず、file handleの存在で従来どおり判定する。OSの権限画面自体は検証対象に含めない。

## 細長い画像の検出マスク

`tests/inference/test_segmentation_geometry.py` は、実際の検出入口から前処理・座標復元・重複候補除去・マスク生成を通し、外部推論セッションの出力だけを代替する。実GPUや配布モデルの精度は検証対象に含めない。

| 利用者が確認する挙動 | 自動テスト |
| --- | --- |
| 1×4096・4096×1画像を主検出モデルで処理しても空画像エラーにならず、元画像寸法の候補マスクを返し、検出枠の内側だけに画素を持つ。元RGBを保持する。 | `SegmentationGeometryTests.test_target_detect_preserves_one_pixel_edges_and_constrains_the_mask` |
| 同じ縦横の画像を補助YOLOモデルで処理しても、候補・元寸法・枠内画素・枠外ゼロ・元RGBを保持する。 | `SegmentationGeometryTests.test_generic_detect_preserves_one_pixel_edges_and_constrains_the_mask` |
| 通常比率と256／257ピクセルの非対称余白で、両モデルのマスク位置と検出枠による制限を維持する。 | `SegmentationGeometryTests.test_normal_aspect_and_odd_padding_preserve_mask_position` |

Pillowの依存関係は `tests.test_updater.UpdaterTests.test_requirements_dry_run_contract_covers_every_supported_python_launcher` で確認する。CUDA・CPU・DirectML・テスト用の4プロファイルすべてで `Pillow>=12.3,<13` を指定し、修正済みの最低版と次のメジャー版の境界をそろえる。

Pillow 12.3の画素列は `get_flattened_data()` で読み取り、`tests/data_integrity/test_persistence_and_authority_transactions.py`、`tests/data_integrity/test_source_state_and_project_restart.py`、`tests/test_project_export_mask_alpha.py`、`tests/workspace/test_project_workspace_persistence.py` を警告がエラーになる条件で実行する。画素値、透過マスク、履歴、プロジェクト再読込の既存の期待値を維持し、警告の除外は追加しない。

## キーボード操作面の契約収集

ED-132.1・ED-132.2 の操作対象は、`test_ui_control_manifest.cjs` でHTML開始タグから収集する。標準のbutton・input・select・textareaに加え、0以上のtabindex、またはseparatorロールを持つ要素を含め、tabindex=-1だけのフォーカス移動先は除外する。小さいHTML fixtureでこの区別と、未登録のキャンバス・分割バーが契約不足として失敗することを確認する。

| 操作面 | 実行結果を照合する既存テスト |
| --- | --- |
| gallerySplitter・candidateSplitter：ポインターと矢印キーによる幅変更、画像・選択・候補の保持 | `test_workspace_splitters_e2e.cjs::workspace pane splitters preserve content and use gesture deltas` |
| compareSplitter：ポインターとキーによる比率変更、上下限、再読込後の保持 | `test_padding_splitter_e2e.cjs::<file>` |
| editorCanvas：実描画操作による各レイヤーの画素変化 | `test_editor_basic_tools_e2e.cjs::basic editor tools keep their pixel-layer contracts` |

4要素は既存の専用試験への対応を`ui-control-manifest.cjs`へ記録し、通常実行とCIで各test IDの収集・実行・成功を照合する。manifest本体の検証IDは `static UI controls have complete executable interaction contracts` とし、ED-132の参照も同時に更新する。

## ブラウザーcoverageの集約

`test_test_discovery.cjs` は、実際に `startJSCoverage()` を呼ぶテストとCIのproducer一覧が完全に一致することを確認する。`test_coverage_js.cjs` は専用の一時ファイルで、初回作成、複数producerの追記による先行結果の保持、不正JSON・配列でない既存結果の拒否を確認する。下書き遷移とimport pickerの両writerは同じ追記処理を使い、coverage収集の失敗時もブラウザーとサーバーを閉じる。

ED-085.1・ED-086.1 の一括履歴は、別画像の筆跡転送をHTTP境界で保留して元に戻す・やり直すを押す。実SQLiteへの保存が完了するまで履歴を変更せず、保存成功時は新しい筆跡を優先し、失敗時は下書きを残して再試行できることを確認する。再表示・ページ再読込後の画素と一括操作の確認状態も照合する。

SD-066.1〜SD-069.1 は `settings/test_model_download_polling_e2e.cjs` で、進捗要求が重複しないこと、取消・次の取得後に届く古い成功／失敗応答が表示やボタンを戻さないことを確認する。通信と時計だけをfixtureに置き換え、取消POSTの保留中は新しい進捗要求を送らず、取消中・取消失敗のいずれも応答後の次回取得で完了状態に進む。開始待ちの閉じる・Escapeを無効にし、開始・既存ジョブ取得・進捗取得の失敗時にはエラー表示と閉じる操作、再試行を維持する。`test_model_download_live_browser.py` は実HTTP・取得worker・Chromiumを接続し、開始応答の遅延、応答喪失後の再試行、再読み込み後の別モデル要求で、同じ実行中ジョブの対象・進捗・取消へ戻ることと、二重取得や未完成モデルの公開がないことを確認する。外部転送だけを4バイトのfixtureに置き換え、実モデルの取得は実行しない。

SD-009.1・SD-010.1 は元画像削除の成功、失敗、後処理待ち、失敗と後処理待ち、ブラウザー事前確認の拒否を実Chromiumで操作する。件数・対象・失敗原因を英語→日本語→英語で再表示し、削除専用の案内と診断ログの元コードを確認する。保存・名前変更向けのエラー案内は変更しない。

WS-002.1 はセットアップの実際の既存環境読込コマンドを、通常パスと日本語・アポストロフィ・角括弧を含むパスで実行し、CUDA・DirectML・CPUの選択を保持することを確認する。依存導入・実GPU・インストーラー全体は実行しない。

SV-096.1 はコピー保存後・元画像削除直前の外部更新を再現し、更新済み元画像・完了したコピー・一覧と保存receiptを保持して削除保留になることを確認する。Windowsの実ファイルハンドルを使い、退避の記録中は別の書込を拒否し、状態と所有権の同時記録、退避成功と取消時の復元を照合する。画像のハッシュ計算や再読込は追加しない。

SV-073.1 は実HTTP接続に画像／マスクZIPの取得と次の一覧要求を続けて送り、ヘッダー送信時にファイルを拡張しても宣言長を越えて送らないこと、切詰め・読込失敗では接続を閉じて二重応答を返さないことを確認する。正常送信とZIPの後始末も照合する。

WS-023.1 は実Chromiumのフォルダー選択・ドロップ・プロジェクト再接続で、子フォルダー列挙の最初の応答を保留して取消す。残りの兄弟を取得せず全階層のiteratorを終了し、途中項目を転送せず、進捗画面を閉じて操作を再有効化する。File System Accessの列挙境界のみを置換し、OSの選択ダイアログは開かない。

WS-021.1・WS-023.1 は読み込み開始応答を保留して画面から一時停止／取消を行い、応答後もその状態を保持することを確認する。取消なら画像転送0件でサーバーセッションを終了し、一時停止なら停止表示と転送0件を保ち、再開後にだけ転送して通常終了する。

WS-021.1・WS-022.1 は `importing/test_directory_scan_lifecycle_e2e.cjs` の実Chromium・OPFSで、処理中の画像が一時停止後に成功・読込失敗・転送失敗となっても「再開」表示と停止状態を保つことを確認する。ファイル読込後の転送開始と、再接続時の元画像欠損も含め、停止中は次のファイルを始めず、再開で残りを取り込み、失敗・欠損を適切に表示する。

WS-101.2・WS-101.4 は実ChromiumとOPFSで元画像参照の背景復元を許可応答中に保留し、改名・JPG変換・同名上書きを完了してから復元を再開する。新しいhandleと更新時刻・サイズ、旧名の削除、無関係画像の復元、古い権限不足表示の除去を確認する。

DI-189.1 は実HTTP接続でJSONの一時保存作成／途中書込みを失敗させ、未読本文を次の要求として解釈せず接続を閉じることを確認する。読了後の不正JSON・配列・不正UTF-8は400を返し、同じ接続で次の正常要求を処理する。


## 画像一覧の順序と連番保存

DI-006.1 は `tests/test_data_integrity_catalog_contracts_e2e.cjs` で、400件の画像一覧で1フレームだけ表示されたカードにはサムネイルを要求せず、スクロール中でも表示が続く末尾のカードは読み込むことを確認する。通過したカードに戻って停止すると、そのサムネイルを取得して表示する。

DI-008.2・DI-009c.1・DI-009c.2 は `tests/test_data_integrity_catalog_contracts_e2e.cjs` で、サムネイル取得に失敗すると自動で1回だけ再試行し、古い要求の失敗が更新後の画像に影響しないことを確認する。再度失敗したカードだけに手動再試行を表示し、拡大後も表示を保ち、再試行成功後は一覧を開き直しても画像が表示される。`tests/gallery/test_gallery_and_save_runtime.cjs` では初回失敗時に案内を出さず、再度失敗すると手動再試行を操作できることを確認する。

DI-050.1・DI-185.2・WS-010.2 は `gallery/test_catalog_reorder_e2e.cjs` で画像一覧の実ホイールスクロール、画像名・寸法がカード内に表示されること、仮想表示件数、画像DOMの標準ドラッグ禁止、専用モードの前後・先頭末尾・キーボード・ポインター移動、フィルター内の前後移動、端での自動スクロール、取消・適用・保存失敗後の再試行を検証する。古い一覧の適用と再取得がともに失敗しても、仮の順序を破棄してエラーを表示する。編集中の順序は元一覧を変えず、適用後に左一覧と保存対象の順序へ反映する。新しい各ボタンと連番のON/OFF・入力・位置セレクトはUI操作台帳にも登録する。

ED-050.2 は `gallery/test_catalog_reorder_e2e.cjs` で左一覧の幅をキーボードで広げたときと最小にしたときの「画像一覧」の幅と並べ替えボタンの位置を比較し、左詰めと狭幅時の折り返しを確認する。

DI-185.2・WS-010.2・SV-011.1 の `gallery/test_catalog_reorder_e2e.cjs` は「画像一覧」の横からファイル名順と追加した順を選び、編集名の数字順、同名の順序保持、編集中の画像、左一覧の絞り込み、画像一覧の検索結果、連番保存の対象順を確認する。処理中・読み取り専用・手動入替中は操作できず、並べ替えに失敗しても直前の順序を保つ。`gallery/test_catalog_order_and_numbering.py` は別フォルダー・再読込・アップロードの新着画像が末尾へ追加され、手動入替・削除・プロジェクト再開を経ても追加順を復元できることと、復元した順序での連番ファイル名を照合する。

SV-011.1 の `gallery/test_catalog_order_and_numbering.py` は2～5桁の最大枚数と桁超過、3種類の命名、既存名への衝突、tokenと出力名の対応を検証する。並べ替えは実HTTP・SQLiteで適用、古い世代と不一致IDの拒否、DB失敗時の順序保持、プロジェクト再開後の復元を確認する。連番名は元画像の編集名と分離し、無変更コピー・上書き改名の原画像バイトを保持する。実HTTP・Chromiumによる操作から3種類の一括コピーと元画像上書きまで実行し、並べた順番と実ファイル名・全バイトを照合する。実OSダイアログやGPUは使用しない。

## 名前だけの保存と範囲合成のメモリ

SV-011.1 の `saving/test_filename_only_save.py` は、加工しないJPEGの名前変更をコピー・上書きで保存し、圧縮データ・画素・EXIFが変わらないことを検証する。従来ジョブと保存tokenの双方、実HTTP・Chromiumの単一保存、ドロップしたOPFSのFileSystemFileHandleも対象にする。ブラウザー所有の画像は元名の消去と新しいhandleへの更新、元名へ戻す連番上書きは保留した手動名の消去まで確認する。親フォルダー選択はOSとの境界だけを置換し、実Windowsダイアログは対象外とする。

`core/test_mask_memory.py` は、除外範囲が存在しない合成で不要な画像全体の除外配列を確保しないことを、NumPyの割当を含むtracemallocのピーク量で検証する。ブラウザーのGC量・プロセスメモリや実GPUの解放を確認した試験とは扱わない。マスクの優先順位・強制除外・除外消しゴム・寸法の規則は既存の `test_mozarie_domain.py` と `core/test_processing_and_service_boundaries.py` で保持する。

画像一覧の順番入替（DI-185.2）は `gallery/test_catalog_reorder_e2e.cjs` で、ドラッグ中の画像追従・移動前の原一覧保持・挿入位置の仮反映・隣接カードのアニメーション・行をまたぐ移動・離した後の後始末・フォルダー選択肢を再構築しないことを検証する。別ポインターの取消は無視し、操作中ポインターの取消・capture喪失ではドラッグ開始時の並びへ戻す。フィルター適用時と動きを減らす設定でも移動・取消を確認する。端の自動スクロールと仮想表示は既存試験で引き続き検証する。

SD-050.1 は `detection/test_confidence_thresholds.py` の実ONNX小型fixtureで主・補助デコーダーのしきい値直下・同値・最大値1.00を検証する。NTD11へ指定値をそのまま渡し、タイルごとの推論でも指定値未満の候補を通さない。既存の設定モーダル・HTTP試験も1.00の伝達を確認する。

SD-134.2 の `test_candidate_expand.py` は画像端と半径128・129pxを含む条件で、局所的なマスク拡張の結果を全画面の楕円膨張または距離計算と画素単位で照合する。

SD-061.3 は `detection/test_sam_mask_selection.py` で、保持画素がわずかに多いだけの膨張候補より検出範囲とのIoUが高い候補を選ぶこと、適度な輪郭拡張は受理すること、手除去優先・同IoU時の品質スコアと順序による決定性を検証する。候補の受理条件・フォールバックは変更せず、色の決め打ちや追加推論を導入しない。私物画像と実モデルの観測はCI fixtureへ混ぜない。

SD-039.1 は実ジョブの主・補助モデル境界で空・負値だけのマスクを与え、通常検出でも空の候補PNGを公開せず、混在する有効候補だけを保存することを検証する。SD-040.1 の `detection/test_predictor_concurrency.py` は実構成の共通ロックを保ち、手の推論中は別画像の輪郭準備が埋め込みを消さないことをイベント同期で確認する。追加ロックは導入しない。

SD-050.1 は `test_detection_dialog_contracts.cjs` の実キーボード操作で、0.95の小数入力、上下キー、取消と再表示、空入力、1.00の保存と個別検出要求を検証する。入力中は数値欄自身を書き換えず、確定時に表示を揃える。

SD-061.3 の `detection/test_exclusion_memory.py` は24候補への手マスク情報の付与から除外確定までの作業メモリを測り、候補ごとの画像全体配列の複製・手マスクの積み重ねを防ぐ。負値の除外、確定した手マスクを優先する規則、RGBと入力マスクの不変も確認する。


## 連番保存の衝突と一括上書き

- `test_native_progress_counts_preparation_and_waits_for_commit_and_cleanup` と `test_browser_progress_and_publication_follow_parallelism`: 実HTTP・Chromiumで準備件数の段階更新、実ファイル書込みの設定並列数、保存先準備・確定・後処理の保留中の未完了表示と一時停止・取消の無効化を確認する。確定・後処理は不明な割合を作らず不定表示とし、後処理が終わってから保存済み件数を確定する。
- `test_browser_publication_respects_single_worker_setting` と `test_browser_write_failure_drains_started_writes_before_rollback`: 同時保存数1の遵守と、失敗後は新規書込みを始めず既に始めた書込みをすべて待ってから復元すること、元画像のbytes保持を確認する。

- `tests/saving/test_numbered_overwrite_batches.py`: 連番の入替・循環でも元画像と画像IDを保ち、保存対象外の同名ファイルをパス読込み・ブラウザー読込みの混在時も一括列挙し、描画・token作成前に止める。SQLite失敗、途中書込み失敗、別プロジェクトの同一元画像への名前・反転状態の追随、更新日時保持、新規出力名を含む連鎖、復旧待ち一時画像の保持、公開後の競合、タブ終了、書込み・復元とジャーナル更新の間の終了で復旧を検証する。
- `tests/saving/numbered_overwrite_live_browser.cjs`: 実Chromium・HTTP・SQLite・OPFSを接続し、元画像の全バイト、一覧名、アクセス情報、未完了tokenを検証する。Windowsの選択画面のみ外部境界として置換する。
- ブラウザーの新規ファイル作成とIndexedDB記録は原子的にできない。所有権を記録する前に終了し、その名前が存在する場合はファイルとバックアップを保持して復旧を保留する。空slotを明示的に解消した後の復旧も自動試験する。OSダイアログそのものは対象外。

## 画像一覧の確認表示

画像一覧の確認済みバッジは左一覧と同じ緑色とし、未確認・非表示には通常色を使う。`gallery/test_catalog_reorder_e2e.cjs` の `overview review badges match the sidebar through review changes hiding and virtual scrolling` は実Chromiumで文字・文字色・背景・枠色・余白を比較し、確認状態と非表示の切替、仮想スクロールによる再描画後も表示が一致することを確認する。

## プロジェクト管理の一覧と詳細

- `tests/workspace/test_project_details.py`: 保存済みのパスなどを読取り、現在のプロジェクトや画像一覧を変更せず、元フォルダーへアクセスしない。
- `tests/workspace/test_project_manager_details_e2e.cjs`: 一覧の5列、完了表示、広さ、行から詳細、戻る、再開、削除、ZIP、パスコピー、失敗時の状態、遅れた応答の無視を実Chromiumで検証する。
- 旧一覧の7列・行クリックによる即時再開は廃止し、対応する旧観測を台帳でretiredにする。

## 全画像自動検出の即時表示

- `tests/workspace/test_project_manager_details_e2e.cjs`: ボタン直後にモーダルと準備中表示が出て、描画後に対象を列挙すること、準備中の開始禁止とキャンセル、初期化失敗、プロジェクト切替後の開始禁止を検証する。
- 個別画像と設定専用モーダルの同期初期化は従来どおり。モデル実機・GPUとWindowsダイアログは本変更の自動試験対象外。
- `detection submit paints preparation before settings and start responses and restores controls on failure`: 設定画面の「検出を開始」の直後も進捗モーダルを先に描画する。設定保存と検出開始のHTTP応答を保留し、準備中表示、開始前のジョブ保持、一時停止・中止の無効化、二重送信防止、両段階の失敗時の復帰を実Chromiumで確認する。設定だけの保存には進捗モーダルを出さない。


起動時とオンライン復帰などで同一画面から復旧を重ねて呼んだ場合は、進行中の復旧結果を共有する。`saving/test_active_save_recovery_e2e.cjs` はHTTP応答を保持して2呼出しの失敗結果が一致し、復旧要求が1回で、完了後の再試行が成功することを検証する。アプリの起動Promiseは既存の後片付けも完了してから解決する。`helpers/app_startup.cjs` はその実Promiseだけを待ち、fixture操作を起動完了後に開始する。固定時間待機や製品内のテスト専用フラグは追加しない。


順番入替の適用中は、画像ボタンの無効化を解除する印を保持する。`gallery/test_catalog_reorder_e2e.cjs` の `reorder apply success/failure/stale restores visible cards after an idle poll without scrolling` は実ポインタードラッグから適用し、HTTP応答待ちに実際のジョブ状態を取得する。適用完了直後にスクロールせず、表示中カードの無効化・薄い表示が解除され、画像をクリックして開けることを確認する。保存失敗時の編集継続と古い一覧の再同期でも解除を検証する。

更新前の検証は `tests/http/test_update_preparation.py` が実HTTPとネットワーク境界で通信・整合性・ZIP構造・VERSION不一致を再現し、本体継続、予約解除、同じ画面からの再POST成功、成功時だけの終了を検証する。`tests/test_settings_dialog_e2e.cjs` は準備表示・二重実行防止・失敗後の再試行を実Chromiumで確認する。`tests/test_updater.py` は公開用 `scripts/build-release.py` そのものが作るZIPを現行のupdaterで展開し、検証済み更新は再取得・再確認入力をせず既存のインストールへ進むこと、update.batが空白・日本語パスを実プロセスで転送することを確認する。`tests/entrypoints/test_server_and_updater_entrypoints.py` は本体の保守ロックを解放してから子プロセスを起動し、子の終了を待たず本体を終了できること、起動失敗時に一時データを片付けることを確認する。

連番コピーでもファイル名末尾を編集できる。`gallery/test_catalog_reorder_e2e.cjs` は入力値が保存要求まで維持されること、`saving/test_filename_only_save.py` は連番のみ・先頭・末尾の各配置で末尾を一回だけ付け、実ファイル保存・同名衝突の事前検出・元画像保持・保存後の空staging削除を確認する。`.mozarie-staging` は同一ドライブで保存を確定するための一時領域として維持する。既存 `test_recursive_save_rename.py` と `saving/test_apply_staging_failures.py` が空フォルダー削除、稼働中内容保持、失敗と再試行を確認する。
連番保存の実HTTP・Chromium試験 `gallery/catalog_numbered_save_live_browser.cjs` と `test_catalog_order_and_numbering.py` は、任意の末尾を入力し、各連番配置・確認済みフィルターで実出力名と元bytesを照合し、上書きでは末尾を追加しないことを確認する。`test_workspace_contract_browser.cjs` のfixtureは起動Promiseとworkspace送信の完了を待ってから閉じ、通信途中の切断をテストの終了条件にしない。
検証済み更新はWindowsの親プロセス終了を待ってからインストールし、読み込み済みDLLを本体側に残さない。updaterの実プロセスハンドル試験で親終了前の待機と終了後の再開、entrypoint試験で成功・失敗・中断すべての一時領域削除を検証する。一時領域以外と領域外のsourceは削除しない。
更新準備の一時領域削除に失敗しても、先に予約を解除する。HTTP試験はOSの削除失敗を注入し、エラー応答、本体継続、同一画面からの次の更新成功を確認する。

更新は取得・検証と「終了して更新」を別操作にする。`tests/http/test_update_preparation.py` は検証後も本体継続、準備済みの再取得では同じ領域を再利用、明示開始だけ終了、キャンセル後の削除・再試行、未準備での開始拒否を実HTTPで検証する。`tests/test_settings_dialog_e2e.cjs` は検証後の確認ボタン、キャンセル、画面再読込み後の復帰、起動方法別の再起動案内（Mozarie.exeは自動、Pythonから起動した場合はserver.pyを手動で再実行）と開始後の二重操作防止を確認する。`tests/test_import_picker_e2e.cjs` は更新通知の閉じるボタンで通知を閉じてから設定を開けることを確認する。`test_exit_without_update_cleans_prepared_files_without_launching_updater` は未開始のまま本体を終了した場合の一時領域削除を検証する。

更新バッチの自己置換は `test_update_batch_self_replacement_preserves_exit_status_across_releases` が実CMDで検証する。v0.5.39・v0.5.42のGit公開アーカイブ内のバッチから現行へ、現行から先頭の長さが変わる次版への更新で、成功・更新不要・中断・失敗の終了コードと余計なコマンドの未実行を確認する。検証済みsource・一時領域・親PIDは環境変数で渡し、日本語と空白の保持、一部だけ指定された場合の拒否、通常の手動更新、起動失敗時の後始末をupdaterとserverの試験で確認する。

保存エラーの診断は `http/test_error_logging.py` が実HTTPで認証、一覧世代に依存しない受信、画面文言・元例外・OS原因のCMDログ、未知フィールドの非記録、改行の一行化を確認する。`http/test_browser_error_reporting_e2e.cjs` は実Chromiumで翻訳済み画面文言と元DOMException、通信断・未処理例外の記録、ログ通信失敗時の再帰防止を確認する。`test_settings_import_regressions.py` のnative JPEGドラッグ試験は日本語・空白の実ファイルを単体・一括・繰返し上書きし、親フォルダー選択なし・画像形式と変換後ピクセル・実bytesを検証する。変換先に既存ファイルがある場合は保存不可の汎用理由ではなく、競合ファイル名を表示し元画像を保持する。

保存開始前の同名検出は `saving/test_save_preflight_conflicts.py` が非連番のPNG→JPG変換でも全対象の競合を実HTTPで列挙し、保存tokenを作らず全bytesを保持することを確認する。`saving/save_preflight_live_browser.cjs` はドラッグ追加から親フォルダー取得、単体・一括の実保存ボタン、全件の注意モーダル、reserve/render開始前の中断、元画像・既存画像・競合しない画像の保持、競合解消後の同じ画面からの再試行と実JPEG保存まで検証する。コピー保存の既存の命名規則は変更しない。

連番の自動桁数は `gallery/test_catalog_reorder_e2e.cjs` の `numbering digits follow loaded image count while modal edits stay independent of filters` が読み込み枚数の増減と99/100・999/1000・9999/10000境界、非表示画像を含む読み込み総数、再表示時の再計算、同じ画面での手入力保持、フィルターで対象を減らした実保存要求の桁数を確認する。画像の再読み込みや走査を追加せず、保存画面を開くときに既存配列のlengthから設定する。

ED-084.2 の `editor/test_range_display_navigation_e2e.cjs` は検出範囲の重なりと除外後の適用範囲を、点滅の両状態・比較表示・反転・拡大・手描き中と確定後・画像切替後の画素で照合する。
同じ試験でモザイクと除外それぞれについて、自動候補同士と手描き・自動候補の重なりを検証する。黒地に不透明度50%で表示し、同色の重なりは単独の色を保ち、異色の重なりは赤の上に青を一度ずつ重ねた色になることを確認する。検出範囲と適用範囲を候補ごとに混在させた場合も照合する。さらに倍率0.73で表示位置を小数に設定し、候補と同じ形の手描き範囲を重ねる前後で両端を含む水平な画素列が変わらないことを検出範囲と適用範囲の両方で確認する。

一括範囲表示の画像切替継承は `editor/test_range_display_navigation_e2e.cjs` が実Chromiumの次・前・一覧選択で確認する。モザイクと除外それぞれの検出範囲・適用範囲、切替先の候補と手描き範囲、旧画像固有IDの破棄、空画像でのタイマー停止と次画像での再開、読込失敗時の旧表示保持、手描き行削除時の全体ON維持、一括OFFと個別表示、一覧クリアによる設定解除を検証する。既存のタイマーを1本だけ使い、画像の再処理や新しい常駐処理は追加しない。

ブラウザー離脱確認は `app/test_browser_leave_confirmation_e2e.cjs` が実Chromiumのhistory.backでbeforeunloadを受け取り、取消後のURL・画像一覧・選択・履歴位置の保持と、承認後の前ページへの移動を確認する。画像の次・前では確認を発生させない。`app/test_startup_catalog_and_detection_controls.cjs` はpreventDefaultと互換用returnValueの設定を確認する。表示文言と操作前の警告抑止はブラウザー仕様に従い、独自の履歴追加や保存処理は行わない。

範囲表示の4ショートカットは `editor/test_range_display_navigation_e2e.cjs` でShift+A/S/D/FのON/OFF、表示方式切替、画像切替継承、入力・モーダル・無効ボタンでの抑止、設定再割当と個別・全体OFFの保存/再読込を確認する。`test_config.py` は4既定キーの一意性と設定保存、旧設定が4キーを既に使う場合に既存割当を奪わず新操作を代替キー・OFFで追加する移行を確認する。`app/test_editor_pointer_focus_e2e.cjs` は通常画面のマウス・タッチ操作後のショートカット復帰と、入力・メニュー・モーダル・キーボードフォーカスの保持を実Chromiumで確認する。

キーボードでフォーカスした取消ボタン・削除対象外の要素の試験は、実際にTabを入力してから対象へフォーカスし、マウス操作後のショートカット復帰とは区別して検証します。既存の取消・削除抑止のアサーションも維持します。

WS-011.1・WS-011.2 は、別フォルダー読込で無名作業へ切り替える旧契約を、開いているプロジェクトへの追加に変更しました。`ProjectCatalogCoverageTests.test_adding_other_folder_preserves_project_sources_edits_and_restart` は別ディレクトリの同名画像、候補・手描き・名前変更・確認状態・履歴の独立、再読込の重複防止、空／破損フォルダー失敗時の全状態保持、再起動後の復元を確認します。既存の順序を保持し、新しい画像は末尾に追加します。`LiveProjectHistoryBrowserTests.test_project_keeps_native_paths_picker_and_drop_imports_together` は実HTTP・SQLite・Chromiumでパス入力、フォルダー選択、画像選択、ドロップを同じプロジェクトへ混在させ、既存IDと確認状態を保持することを確認します。OSの選択画面だけを実OPFSハンドルで置き換えます。別ソース同名画像のZIP出力試験も、公開のフォルダー追加経路から検証します。

WS-084.1 の `projects/test_first_import_project_prompt_e2e.cjs` は既存プロジェクトと同じパスを指定し、「プロジェクトを作成せず開く」または「現在のプロジェクトに追加」で確認や作成提案が繰り返されず、指定した作業先の画像一覧に反映されることを確認する。`http/test_project_http_endpoints.py` は同じフォルダーを一時作業と別プロジェクトで読み込んだ後、元のプロジェクトを開き直して画像と確認済み状態を照合する。フォルダー選択画面からの追加では追加ボタンを一つだけ表示する。

WS-086.1 の `projects/test_first_import_project_prompt_e2e.cjs` は「別プロジェクトとして作成」で末尾のフォルダー名が入力され、キャンセルと重複名エラーで現在の作業が残ることを確認する。別名で再試行するとフォルダーと名前を一緒に送信し、読み込んだ画像・現在の作業名・管理一覧の新旧両プロジェクトを確認できる。`http/test_project_http_endpoints.py` は名前の不備や読込失敗で一覧を変えず、成功後に新旧の作業を独立して開き直せることを実HTTPで検証する。

WS-084.1 の `workspace/test_project_manager_details_e2e.cjs` は Chromium の専用ファイルシステムと IndexedDB で、同じフォルダーの確認に現在も登録のあるプロジェクトだけが表示されることを検証する。最後の登録が外れた別プロジェクトの記録がブラウザーに残っていても確認は出ず、現在のプロジェクトの別名で記録されたフォルダーには既存の登録IDで画像を追加する。

WS-036.4 は `LiveProjectHistoryBrowserTests.test_source_delete_navigation_restores_editor_and_candidate_controls` と `test_list_removal_navigation_restores_editor_and_candidate_controls` で確認します。実HTTP・SQLite・Chromiumで削除応答を保留して処理中の無効化を観測し、絞り込み後の次画像・末尾の前画像へ移動した後のツール、検出候補・手描き3層、一括ボタンの再有効化と実操作を確認します。確認済み画像は移動先から除外し、絞り込み対象がなくなると編集不可へ戻します。終了時に候補欄を一度再生成し、全画面の状態更新ごとの再生成は追加しません。

SV-059.1・SV-059.3・SV-060.1・SV-061.1 は `InferenceResourceLifetimeTests` で補強します。通常検出と境界検出が元画像を推論前に閉じて参照を破棄すること、RGB入力の値・書込み可能性を保持すること、4MiBの付随データを推論中に保持せず元ファイルを変更しないことを確認します。マスクPNGの正負・ゼロの画素と入力非変更を確認し、保存時の一時配列がint64全面配列へ膨らまないことを計測します。DirectMLの外部ランタイム・推論モデルだけをfixtureへ置き換え、公開の自動検出を完了・中止・失敗・再実行し、モデル弱参照の消滅とCPUモデル再利用を確認します。実機ドライバーのVRAM値は確認済みと扱いません。

ED-106.3 の `test_rapid_manual_strokes_keep_save_regions_local_and_history_exact` は、最初の筆跡を確定するときに変更部分だけを1回読み取り、一覧にも同じ判定を使うことを確認する。

ED-106.3 の `tests/editor/test_draft_residency_e2e.cjs` は、手描きモザイク・除外・除外消しゴムの各レイヤーをOFFにし、離れた位置への描画で再びONにしたとき、以前の位置にも処理が反映されることを合成マスクの画素で確認する。永続履歴とローカル履歴の両方で実行する。

ED-106.3 は、実HTTP・SQLite・Chromiumで先頭の保存応答を保留したまま8回の手描きを確定し、各保存の変更範囲・レイヤーが累積せず、全操作を元に戻す・やり直すことで3層の画素を復元する試験へ対応します。保存失敗からの再試行とサーバー側の最終画素も確認します。非instrumentedの4K性能試験は20回の確定・保存後に次のドラッグを計測し、保存待ち時間を描画遅延へ混ぜません。履歴の上限や間引きは追加しません。

WS-037.2 は2万件の実ブラウザー一覧で拡大・縮小、深いスクロール位置、選択、フィルター、拡縮後のドラッグ入替と取消、読取専用、Enter操作、サイズ端の無効・再有効を確認します。既存の仮想一覧の列数と行高だけを変え、新しい全体高さを反映してから表示位置を調整します。同じID/URLで表示を維持するサムネイルの再取得を防ぎ、新たに表示する画像の初回取得は許容します。

## 起動時の更新通知

SD-096.1 は `test_settings_dialog_e2e.cjs` で、起動時とバックグラウンドから初めて表示した際のヘッダー右上の更新通知、幅900・1024・1280pxでの画面右上への重ね表示と表示前・表示中・閉じた後のボタンとステータス欄の位置維持、作業中のフォーカスと画像移動、設定の情報タブへの移動、通知を閉じた後の設定ボタン操作、更新を自動開始しないことを確認する。

## 余白からのドラッグ

ED-129.1 の `test_editor_direct_observations_e2e.cjs` は余白からのドラッグでモザイク・除外・除外消しゴムが画像端から効くこと、1回の取消で元の画素に戻ること、境界矩形・境界ブラシの領域が画像内に収まることを確認する。画像に届かない操作ではマスク・履歴・境界を変更しない。`test_startup_catalog_and_detection_controls.cjs` は余白でのドラッグ開始と取消、バケツと4点境界の余白クリックの無視を検証する。

## 閉領域バケツ・囲み塗り・部分置換

ED-105.2 の `test_area_fill_e2e.cjs` はモザイク・除外ともに、画像外の始点・終点を含む三角形を閉じたときの斜辺と画像端の交点を塗り対象の画素列で照合する。画像外だけの囲みでは変更を送信しない。

ED-004.3・ED-008.2・ED-105.2 は `tests/editor/test_area_fill_worker.cjs`、`tests/editor/test_area_fill_e2e.cjs`、`tests/test_area_fill_live_browser.py` で、モザイク・除外それぞれの自動候補と手描きの壁、閉じた穴だけの塗り、開領域の無変更、囲みの直線閉鎖、実画素プレビューと取消を検証する。既存の色による塗りつぶしは別ツールとして保持する。

ED-114.3 は `tests/editor/test_area_fill_e2e.cjs` でモザイクと除外の閉領域バケツ・囲み塗りに「範囲内の既存処理を上書き」が表示されることと設定の保持を確認する。`tests/editor/test_area_fill_workspace.py` と実HTTP・SQLiteのブラウザー試験で、部分置換のON/OFF、範囲外と候補属性、候補PNG・手描き3層の実データ、1回の履歴復元、再起動と保存出力を照合する。候補切断は新IDへ保存し、過去のマスクは履歴参照から復元する。SQLite書込失敗と古い編集要求はマスク・履歴・一時ファイル・操作ボタンの状態まで確認する。ED-106.4 は4K画像の抽出・走査をWorkerへ渡し、画面の応答と行単位の結果量を実ブラウザーで検証する。

## 初回画像読込後のプロジェクト作成

WS-012.2・WS-011.3 は `tests/projects/test_first_import_project_prompt_e2e.cjs` で、パス・ファイル・フォルダー・ドロップの入口、取得できるフォルダー名、作成・取消・Esc・空取込・部分失敗・再試行を操作する。再試行で作成に成功したら、ダイアログの `close` イベント後にタイトルが「名前を付けて保存」に戻ることを確認する。内部の再接続・復元処理は作成確認を開かず、作成は現在のworkspaceを昇格し、既存画像と履歴を維持する。実Windows画面は表示せず、選択結果を外部境界のfixtureで渡す。

同じWS-011.3・WS-012.2を tests/test_first_import_project_live_browser.py でも検証する。実HTTP・SQLiteと実ファイル／フォルダーハンドルで昇格し、再読込・元に戻す・やり直す・プロジェクト再開後の元画像、画像ID、順序、マスクPNG、履歴を照合する。作成確認中の同一一覧再取得は許容し、別の画像一覧へ変わった場合は作成を中止する。

ED-004.1・ED-008.1・ED-009.1・ED-010.1・ED-014.1・ED-112.2は tests/editor/test_color_fill_connectivity_e2e.cjs でも検証する。色差の境界、離れた同色、斜めだけの接触、透明な境界を含む画像を実クリックし、両役割のマスクを全画素照合する。反転と比較表示の座標、画像移動後の保持、許容値保存の連続失敗後に最後の保存成功値へ戻ること、再試行と再読込を確認する。

部分置換の連続実行では、現行候補だけがキャッシュPNGとして残ることも検証する。古い候補PNGはコミット後だけ削除し、履歴用DBデータから8回の元に戻す・やり直す・再起動後のマスクを復元する。書込失敗時は旧キャッシュを維持する。

先のアップロードだけ成功し後続が失敗した場合も、汎用エラーを閉じた後に取り込み済み画像の作成確認を一度開く。作成の失敗・再試行で成功済み画像を保持することを実ブラウザーで確認する。

範囲の全体表示は、現在画像の候補を個別OFF・無効・削除・一括削除しても設定を維持する。tests/editor/test_range_display_navigation_e2e.cjs の追加試験で両役割と検出／適用表示の16組合せを操作し、前後の画像での実際の点滅画素、単一タイマー、ボタン表示を確認する。明示的な全体OFFと個別だけの表示は次画像へ引き継がない。

色許容値の保存応答を遅らせ、その間に既存処理の置換設定を保存する試験も行う。許容値の応答が別設定を古い値へ戻さず、画面・内部状態・サーバーと再読込後の設定が一致することを確認する。

領域計算Workerの実際の例外でも、翻訳済みエラーを表示し、マスク・履歴を変更せず全ツールの操作ロックを解除する。新しいPython編集テストは標準unittest探索の対象とし、CIの収集manifestでも台帳との一致を検証する。

### Windows 版の配布と更新

`tests/test_updater.py` の `test_windows_download_and_update_keep_one_installed_launcher` は、Windows 版の直下に `Mozarie.exe` が入り、更新 ZIP は実行ファイルを含まずインストール済みの起動ファイルが維持されることを確認する。

### 専用ウィンドウの起動・終了と更新の引き渡し（SD-017.1）

`tests/test_config.py` は終了確認の初期値・旧設定の補完・無効化後の再読込を検証する。`tests/test_settings_dialog_e2e.cjs` は WebView2 の通信を置き換え、実 Chromium で専用ウィンドウだけが終了要求に応答すること、重複要求と取消、設定の保存完了までの終了保留、保存失敗時の終了中止、再読込後の確認省略と設定からの再有効化を検証する。Windows の閉じるボタン自体は対象外。

`tests/test_desktop_launcher.py` の `ManagedDesktopTests` は画面の代わりに子プロセスを起動し、ループバック通信と標準入出力で起動完了、起動失敗、通常終了、更新終了を検証する。ブラウザー設定にかかわらず専用画面を使い、失敗時はブラウザーを開かない。更新時は画面の終了後に検証済みの日本語パスを渡し、終了コード 10 でランチャーに戻る。Windows の実画面表示は検証対象外。

WS-001・WS-002 のアプリ内セットアップは `tests/test_runtime_profile_subprocess.py` で、指定した Python から対話なしで環境を作成し、初回 GPU 確認失敗後の再試行で完了すること、既存環境は失敗時にも残すことを検証する。手動セットアップの完了時は、配布版で `Mozarie.exe`、ソース環境で仮想環境の Python と `server.py` を案内する。依存パッケージの取得と実機での GPU 確認は代替する。

## Windows 版の起動と更新

`tests/test_onnx_adapters.py` の `test_setup_and_runtime_probes_use_compatible_onnx_ir` は、初回セットアップと実行時の両方の診断モデルが IR 8・opset 17 で生成され、実際の ONNX Runtime で CPU 推論できることを検証する。

`tests/entrypoints/test_windows_launcher.py` は配布用の C# 起動処理を `LauncherHarness.cs` と一緒にコンパイルし、一時環境で実際の Python 子プロセスを起動する。初回の同意と取消、実行方法の選択、失敗後の再試行、環境の修復、WebView2 だけの不足、起動完了通知と異常終了、更新時のパスとプロセス ID の受け渡し、成功時だけの再起動、一時ファイルの後始末を検証する。OS のインストーラーと画面操作、子プロセスの処理内容は試験用に置き換える。

## プロジェクト削除時の元画像（DI-218）

`tests/http/test_project_http_endpoints.py` の `test_delete_project_images_*` は、登録済み画像の限定、処理中の拒否、削除準備中の変更抑止、元画像の差し替え、ブラウザー側の削除完了確認、一部失敗後の再試行、応答消失時の再送を検証する。通常の削除で元画像が残ることは `tests/workspace/test_project_catalog_lifecycle.py` で確認する。

WS-080 のプロジェクト削除は `tests/workspace/test_project_manager_details_e2e.cjs` で、「キャンセル」への初期フォーカス、画像データ削除の初期オフ、警告・確定文言の切替、キャンセル後の初期化を確認する。Chromium の一時ストレージ上で処理中の拒否、元画像変更時の中断、登録画像のみの削除、応答喪失時の同一トークン再試行、成功後の保存済み参照の解放を検証する。OS の権限ダイアログは対象外。

## 出力フォルダーごとの連番（SV-011）

`tests/test_data_integrity_catalog_contracts_e2e.cjs` は、別の親フォルダーを持つファイルを並列に取り込む際の読み込み元ID、同じ親の再利用、親が不明な画像の分離、失敗したファイルの仮登録解除、プロジェクト再開時の既存ID維持をChromiumとIndexedDBで確認する。

`tests/test_browser_save_runtime.cjs` は、親フォルダーの選択をまとめて再試行でも再利用し、同じハンドルの比較を繰り返さないこと、コピーの保存先階層設定が反映されてから連番を要求することを確認する。`tests/gallery/test_catalog_reorder_e2e.cjs` は、チェックボックスの初期値と有効状態、同名フォルダーと同じ親を指す別ハンドルの区別をChromiumで確認する。

`tests/gallery/test_catalog_order_and_numbering.py` の `test_directory_numbering_*` は、選択順にフォルダー単位で連番を振り、各フォルダーの最大件数で桁数を判定することを確認する。上書きは元画像の親フォルダーまたはブラウザーで判別したグループ、コピーは保存先の階層設定に従う。ループバックで保存名を取得し、コピーと上書き後の画像データを照合する。

SV-011.1 は同ファイルで、パスから読み込んだ画像とブラウザーで追加した画像を混ぜて上書きする場合に、同じ親フォルダーでは連番を続け、同名の別フォルダーでは個別に採番することを確認する。専用ウィンドウではドロップ時の応答で受け取った親パスを保持し、照合に使う。親パスが不明な場合に限り、照合用の一時フォルダーを作成して回収する。同じ原本を両方から追加した場合は、編集名やディレクトリ別連番の設定にかかわらず上書きを衝突として拒否し、コピー用の連番は生成できる。

`test_legacy_shared_browser_source_rejects_collisions_before_writes_and_allows_swaps` は旧版の読み込み元が同一の画像について、選択内の重複と未復元を含む対象外の登録名との衝突を保存開始前に拒否し、選択画像間の名前交換は許可することを確認する。
