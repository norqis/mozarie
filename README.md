<p align="center"><img src="static/images/long_logo.png" alt="Mozarie" width="400"></p>
<p align="center"><a href="https://raw.githubusercontent.com/norqis/mozarie/main/site/assets/demo1.png"><img src="https://raw.githubusercontent.com/norqis/mozarie/main/site/assets/demo1.png" alt="Mozarieの作業画面" width="960"></a></p>

[English](README.en.md) · [最新版](https://github.com/norqis/mozarie/releases/latest) · [不具合を報告](https://github.com/norqis/mozarie/issues)

Mozarieは、画像のモザイク範囲をローカルで検出・編集するWindowsアプリです。

## 主な機能

- PNG、JPEG、WebPの画像・フォルダーを読み込み、現在または全画像を自動検出
- 候補の確認、除外、削除、モザイク／除外ブラシ・消しゴム・境界ツールによる修正
- 手の領域の除外と、モザイクより優先する強制除外
- 現在画像、モザイクあり、確認済みのコピー保存または元画像への上書き
- 非表示にした画像は一覧の通常表示、全画像自動検出、保存・マスク出力の対象から除外。元画像と編集データは保持し、再表示すると作業を続けられます

## インストール

1. [Windows版（mozarie-windows.zip）](https://github.com/norqis/mozarie/releases/latest/download/mozarie-windows.zip)をダウンロードし、書き込み可能なフォルダーに展開します。
2. 展開したフォルダーの `Mozarie.exe` を開きます。初回は実行方法（NVIDIA GPU、AMD / Intel GPU、CPU）を選んで**セットアップ開始**を押します。
3. 専用ウィンドウが開いたら、**設定 > 検出**で基本モデルを指定します。次回からは `Mozarie.exe` だけで起動できます。

64ビット版Windowsが必要です。初回はインターネットに接続してください。必要に応じてPythonとMicrosoft Edge WebView2をインストールします。ダウンロード量は実行方法により数GBになります。専用ウィンドウの初回起動時と部品の更新時は、NuGetからWebView2 SDKを取得し、SHA-256を照合したうえで必要なファイルを `%LOCALAPPDATA%\Mozarie` に保存します。

専用ウィンドウに画像をドロップすると、親フォルダーを選び直さずに上書きできます。**上書きで拡張子を変えると、元ファイルは新しい拡張子の画像に置き換わります。**

`mozarie.zip` はアプリ内更新用です。初回インストールには `Mozarie.exe` を含む `mozarie-windows.zip` を使用してください。

<details>
<summary>手動でセットアップしてPythonから起動する場合</summary>

- 64-bit Python（Python Launcher `py`）
  - NVIDIA/CUDA: Python 3.11〜3.14
  - AMD/DirectML: Python 3.11 または3.12
  - CPU: Python 3.11 または3.12

#### セットアップ

```powershell
.\setup.bat
```

`setup.bat`はGPUを検出し、NVIDIA/CUDA、AMD/DirectML、CPUの順に選択します。手動で選ぶ場合は、実行前に`MOZARIE_RUNTIME`を指定します。

| 値 | バックエンド |
| --- | --- |
| `cuda` | NVIDIA/CUDA |
| `directml` | AMD/DirectML |
| `cpu` | CPU |

AMD/DirectMLを指定する例:

```powershell
$env:MOZARIE_RUNTIME = "directml"
.\setup.bat
```

CUDA版とDirectML版のONNX Runtimeは同じ`.venv`へ混在させないでください。既存環境と選択したバックエンドが異なる場合、`setup.bat`はパッケージを変更せず停止します。バックエンドを切り替える場合は、必要に応じて`.venv`をバックアップして削除し、`setup.bat`を再実行します。

#### ブラウザーで起動

```powershell
$env:MOZARIE_BROWSER = "1"
& ".\.venv\Scripts\python.exe" .\server.py
```

ブラウザーの自動起動を無効にしている場合は、表示されたURLを開きます。以前のファイルアクセス権や保存途中の記録を使うには、以前と同じブラウザープロファイルとポートで開いてください。

</details>

## モデル

### アプリからダウンロード

**設定 > 検出**で使うモデルの**ダウンロード**を選びます。SAMは選択中の種類だけを取得します。

| 用途 | ファイル | 配布元 |
| --- | --- | --- |
| 輪郭補正・境界ツール・手の除外 | <ul><li><code>sam_vit_b_01ec64.pth</code></li><li><code>sam_vit_l_0b3195.pth</code></li><li><code>sam_vit_h_4b8939.pth</code></li></ul> | [Meta Segment Anything](https://github.com/facebookresearch/segment-anything#model-checkpoints) |
| アニメ調の手検出 | ONNX | [anime_hand_detection](https://huggingface.co/deepghs/anime_hand_detection) |
| 手の輪郭補正 | safetensors | [HandSegNet anime SDXL](https://huggingface.co/Ov3rLoRd-MLEngineer/handsegnet-anime-sdxl) |

### 自分で用意するモデル

NTD11は成人向けモデルです。Civitai.comへログインして年齢確認を済ませ、ZIPを取得・展開します。匿名アクセスでの取得は保証されません。

モデルは**設定 > 検出**の**参照**から指定します。

| 用途 | 用意するもの | 配布元 |
| --- | --- | --- |
| 基本の性器検出 | 配布元のONNX（変換不要） | [配布元](https://huggingface.co/01miku/anime-nsfw-segm-yolo26) |
| NTD11補助検出 | NTD11 ZIP内の`.pt`をONNXに変換 | [NTD11 ZIPを取得](https://civitai.com/api/download/models/2350456?fileId=2240838) |
| Sensitive補助検出 | Sensitiveの`.pt`をONNXに変換 | [配布元](https://huggingface.co/sugarknight/sensitive-detect) |

> **`.pt` ファイルの注意:** NTDを含むPyTorchの`.pt`は読み込み時にpickle経由でコードを実行し得るため、記載した配布元以外の`.pt`は使用しないでください。

初回セットアップ後、MozarieフォルダーでPowerShellを開き、変換コマンドを実行します。

NTD11の変換:

```powershell
& ".\.venv\Scripts\yolo.exe" export model="ダウンロードしたNTD11の.ptファイルのパス" format=onnx imgsz=1024 batch=1 dynamic=False simplify=False opset=17 nms=False end2end=False device=cpu
```

Sensitiveの変換:

```powershell
& ".\.venv\Scripts\yolo.exe" export model="ダウンロードしたSensitiveの.ptファイルのパス" format=onnx imgsz=1024 batch=1 dynamic=False simplify=False opset=17 nms=False end2end=False device=cpu
```

変換したONNXは元の`.pt`と同じフォルダーに同名で保存されます。設定でそのONNXを指定し、モデルの状態が有効なことを確認して検出を実行します。

モデルの配布条件・ライセンスは、各配布元と[第三者ライセンス・モデル配布元](THIRD_PARTY_NOTICES.md)を確認してください。

## 使い方

自動検出の同時処理数は、GPU・CPUともに1以上で指定できます。実効上限は対象画像数です。DirectMLでは実効並列数は1になります。

1. 画像またはフォルダーを読み込みます。
2. 現在の画像または全画像に自動検出を実行します。
3. 右側の候補を確認し、必要に応じてブラシ、消しゴム、境界ツールで修正します。
4. 保存対象を選び、コピー保存または元画像へ上書きします。

非表示は元画像を削除せず、候補、手描き、確認状態も保持します。非表示中の画像は全画像自動検出、保存、マスク出力を開始できません。再表示してから編集または出力してください。

プロジェクト管理でプロジェクトを削除しても、元画像はディスクに残ります。**「画像データも削除する」**（初期値はオフ）を選ぶと、非表示の画像を含め、登録されている元画像も削除されます。他のプロジェクトで同じファイルを使っている場合も元に戻せません。

GPUを使う場合は、**設定 > 検出**で選択します。GPUが対応しない演算はCPUが補助します。GPUの初期化・実行に失敗してもCPUで自動再試行しません。GPUメモリが不足した場合は、ほかのGPUアプリを閉じるかCPUへ切り替えてください。

## 更新

**設定 > 情報 > 更新を確認**で新しいバージョンが見つかったら、**更新**を押し、**取得・検証する**を選びます。検証後に**終了して更新**を押すと、Mozarieが終了し、更新完了後に自動で再起動します。設定、モデル、作業中の画像は保持されます。

Pythonから起動した場合は、更新完了後に `server.py` をもう一度実行してください。Mozarieを終了して `update.bat` から更新することもできます。

## 困ったとき

- **モデルを読み込めない:** ファイル形式と、SAMの種類・ファイルの組み合わせを確認してください。
- **GPU、CUDA、DirectMLのエラー:** ほかのGPUアプリを閉じる、別のGPUを選ぶ、またはCPUへ切り替えてください。
- **解決しない:** エラー文を添えて[Issues](https://github.com/norqis/mozarie/issues)へ報告してください。

## テスト

依存関係を準備して、バックエンドとフロントエンドのテストを実行します。

```powershell
py -3.12 -m venv .venv-test
& ".\.venv-test\Scripts\python.exe" -m pip install -r requirements-test.txt
npm ci
node scripts/test-quiet.cjs all
```

自動テストはHTTP、SQLite、実ファイル、ブラウザーUIの契約を確認します。`frontend`と`all`はcoverage完了後に、coverageを付けない20,000件カタログ性能試験も1回実行します。確認範囲と検証対象外の扱いは[自動テストとの対応](https://github.com/norqis/mozarie/blob/main/docs/test-traceability.md)に記載しています。

## ライセンス

Mozarieは[MIT License](LICENSE)で公開しています。第三者コンポーネントとモデルの情報は[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)を参照してください。
