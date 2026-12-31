# 工作守則（給 Claude 看）

消防審勘文件管理工具：以案件為中心：案件檔案、依類別套用 Word 模板產出文件、PDF 編輯。公司同事各自用 exe，透過 Google 雲端硬碟共用「審勘文件系統」資料夾。

這份只寫「看程式看不出來」的事：守則、資料格式、踩過的坑。新增內容前先想：看程式就知道的不要寫；過時的直接刪。

## 溝通
- 使用者沒有程式背景：用**繁體中文、白話**，術語要附一句解釋。回報要說「改了什麼、怎麼確認」，不要只貼指令或程式碼。
- 需求、情境或問題不清楚時先問。UI 原型要用系統實際畫面做。
- git 操作由 Claude 代勞。
- 畫面文字越少越好，一眼看懂；不必要的說明直接刪。

## 絕對不能上傳到 GitHub（repository 是公開的）
- 金鑰、密碼、Token
- 案件資料、產出的 Word/PDF、掃描檔、模板 .docx、系統設定.json
- 常用資料與任何真實的人名、電話、地址、證號、統編；印章、簽章圖檔與簽章人員姓名。程式內建的預設值、測試資料也不行

每次 commit 前先檢查差異內容。

## 版本與發布
- 版本號：HTML 裡的 `APP_VERSION`，改版時同步寫 CHANGELOG.md（白話）。改了 `shell/` 才要調升 `main.go` 的 `ShellVersion`。
- 「存檔上傳」＝ commit + push 到 main，**不發布**。開發中的版本，CHANGELOG 標題一律寫「（尚未發布）」；**標題一有日期，push 就會自動發布**。
- 「發布 vX.Y」＝使用者明確說才做：跑完 `bash tests/run.sh` 和 `bash tests/cases.sh` 全部通過 → 標題改成日期 `## vX.Y（2026-11-10）` → push 到 main → GitHub Actions 建 Release → 用 `curl -sSL https://github.com/q169920t/fire-review-docs/releases/latest/download/latest.json` 確認版本號。
- 平常改功能只跑必要的測試，不用每次跑全部。
- 退回舊版：把舊程式碼用**更高的版本號**重新發布，不要刪 Release。
- 這個雲端環境不能推標籤、不能直接建 Release（403）。
- 設定格式有變動要寫升級程式（`migrateSettings`），不可遺失使用者資料。系統設定是全公司共用的：新版才看得懂的設定或模板，等新版發布、同事更新後再寫進雲端硬碟。

## 架構
- `app/審勘文件管理.html`：主程式，畫面與功能都在這一個檔。`shell/`：exe 外殼（Go + WebView2），只管視窗、本機檔案、線上更新，並注入 `window.__NATIVE__`；HTML 偵測到就用 `NDir`／`NFile` 代替瀏覽器的資料夾物件。
- 線上更新：只改 HTML 時重新載入畫面即可；`ShellVersion` 調升時會換 exe 並重開。
- 換圖示：換 `app.ico` 後重跑 `llvm-windres-18 --target=pe-x86-64 -i app.rc -o rsrc_windows_amd64.syso`，並調升 ShellVersion。
- 系統資料夾預設位置：`G:\我的雲端硬碟\##歌珊\審勘文件系統`（OneDrive 桌面有舊副本，不要用）。子資料夾：`templates`、`案件紀錄`、`案件管理`、`字型`、`印章庫`、`簽章圖`。

## 開發環境
- Go：`export GOPROXY=direct GOSUMDB=off GOTOOLCHAIN=local GOFLAGS=-mod=mod`。
- 測試：`bash tests/run.sh`（整套，需要 pypdf、pypdfium2、reportlab）；`bash tests/cases.sh`（只測案件管理）。
- e2e 會套用一次「更新」，舊程式留在 `/tmp/fire-e2e/home/cache/app.html`；另外測試前先刪掉，否則開到舊版。Playwright 選檔不能用中文檔名，先複製成英文檔名。
- 這裡開不了 Windows 視窗；視窗、選資料夾、換 exe 要請使用者試。
- 寫回使用者電腦的檔案，要確認版本號正確再回報。

## 資料格式與容易踩的坑

**模板與文件產出**
- 改字存在 `cs.edits[文件id] = { file, paras: { 段落編號: 新文字 } }`；段落編號是 `document.xml` 裡 `w:p` 的順序（含表格），只對同一個模板檔有效。頁首頁尾不開放修改。
- 條件標記：`{列:13}`、`{列:□變更使用}`，逗號＝且、`|`＝或、`!`＝非；不符就刪段落或整列。`{序}` 自動編號。
- 檢查表上有的項次，是否產出由檢查表決定，不看 `docChoices.include`。`no` 為負數＝檔名不加編號。模板版本可帶自己的 `no` 與 `clSet`（工廠版切結書），所以項次一律看 `cd.doc.no`。
- 項次重複要「同項次且同名稱」才算（委託書與報備書都是第 8 項）。
- 專技人員：監造人、裝置人預設同設計人，`syncPros()` 會把值複製到 `cs.values`，其他地方直接看 `cs.values` 就好。`perRole` 文件依受託人分份，id 是 `j08@監造人`。
- □ ■ 的字要補 `eastAsia` 提示，否則 Word 會用英文字型顯示而變小。
- e2e 依賴 `#checkResult`、`#pvpane`、`.card.step h3`、`.editbar` 和按鈕文字「存檔」「重新產出…」。

**文件紀錄**：`案件紀錄\<使用者>.json` 每人一份。已產出的文件按「存檔」只寫 `draft`／`draftAt`，Word 不動；重新產出時舊檔移到 `_舊版`。修正模式啟動時不把日期改成今天。
- 屬於哪個案件：先看 `案件管理\紀錄` 的 `doc|<文件編號>`（`{c: 案號}`，空字串＝不屬於任何案件），沒有才看文件自己的 `cmId`。連到「已不在清單上」的案件要當成未連，不然會找不到。
- 換成別份文件前一律先 `leaveForm()`（沒存檔會問）；載入、存檔、產出後要 `markSaved()`。
- 一個資料夾只能放一份 `案件資料.json`，第二份由 `cmGenDir` 放到子資料夾。

**PDF 編輯**（`PE-JS` 區段）
- 標註座標＝畫面看到的方向、單位 pt、左上原點；畫面與匯出必須共用同一套排版與路徑（`peParts`、`peLayout`），不可各寫一份。
- 刪除原有物件（`pg.del`）的識別碼是在**原始來源檔**裡的順序，永遠從原始檔重算；改解析方式會讓舊 `.pdfedit` 對不上。
- 新增頁面屬性時，要一起改 `peThumbBox`、`peBuildPdf` 的「有沒有東西要畫」、`peSig`。
- 選取變更只呼叫 `peRefreshSel()`，用 `peRender()` 縮圖會閃。打字中點工具列不可重畫工具列，否則要點兩次。`peDown` 會重畫整層，瀏覽器的 click／dblclick 不會發生。
- pdf.js 的背景執行緒全程式共用，**不可呼叫 `doc.destroy()`**。
- exe 版用 `showOpenFilePicker`／拖放拿到的是真的瀏覽器檔案物件，寫入前一樣要先要權限，不可用 `!NATIVE` 略過。
- MB 以 1,000,000 bytes 計，上限預設 8（消防局審勘系統的限制）。A1 圖面壓縮不能糊。
- 快速簽章的位置、尺寸在 `PE_SIGN`（A1 橫向），要和原本的簽章小工具一致。

**案件管理、追蹤事項**（`CM-JS` 區段，搭配會計系統 `q169920t/Goshen_Accounting` v3.5.0 以上）
- **絕對不能出現任何跟錢有關的資料。** 會計端 `src/26_CaseShare.gs` 的 `shareCase_` 是白名單，要多帶欄位先問使用者。
- 只給審勘類案件（承攬範圍有審勘、圖審或會勘），而且前置作業（評估報價、報價確認）已完成；「其他」和只有工程的不給。規則兩邊各有一份：會計端 `shareReady_`、這裡 `cmShown`，要一起改。前置作業只能由會計推進。
- 資料在系統資料夾 `案件管理\`：`案件清單.json` 由會計系統每 5 分鐘寫，這裡只讀；`回傳\` 一筆變更一個檔，結果寫在清單的 `results`；`紀錄\<使用者>-<電腦>.json` 每人只寫自己的檔，讀取時合併、同一項取最後改的，這樣雲端同步才不會互相覆蓋。
- 案件檔案的改名、複製、刪除等走外殼 `/api/fs`（`shell/files.go`，ShellVersion 1.2 起）。會蓋掉或移除的舊檔一律先進資源回收筒。
- PDF 編輯只有一份內容：`PE.cm`＝屬於哪個案件、`PE.home`＝匯出預設資料夾；換到別的案件時顯示提醒，不可直接沿用，否則會存錯案件。
- 案件資料夾存 `{abs, root}`，依「相對於系統資料夾的位置」換算成每台電腦的路徑。
