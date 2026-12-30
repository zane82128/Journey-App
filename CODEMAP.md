# Journey App 程式地圖

先讀 AGENTS.md 與 docs/HANDOFF.md，依任務查下表。產品規格見 docs/PRD.md，已核准取捨見 docs/DECISIONS.md，驗收證據見 docs/QA.md。

| 範圍 | 入口與職責 |
|---|---|
| App 與 PWA | src/main.tsx 掛載與 Service Worker，src/app/App.tsx 處理路由與登入，pwa.config.ts 產出離線外殼。 |
| 旅程與行程 | src/features/trips/TripList.tsx 建立旅程；Planner.tsx 管理編輯草稿、日期、地點與儲存；TripDays.tsx 顯示每日行程及排序。 |
| 資料層與權限 | src/features/trips/tripModels.ts 定義模型與驗證；trips.ts 以 revision 交易儲存；tripCompanions.ts 處理角色及活動；firestore.rules 強制存取權限。 |
| 地點與 AI | src/features/guide/TripPlaces.tsx 為想去倉庫與既有地點入口，WarehouseControls.tsx 提供快速新增與匯出；warehouseVotes.ts 管理獨立投票集合與排序，權限由 Firestore Rules 強制。TripGuideResearch.tsx 顯示整理預覽。src/features/ai/AiPlaceSchedule.tsx 與 BatchPlaceSchedule.tsx 處理單筆及批次排程；AiTripImport.tsx 為新旅程匯入。 |
| API 與 Worker | src/services/aiImport.ts 為認證請求、錯誤及重試資訊；worker/index.mjs 為端點；worker/ai/parsePlaces.mjs 為零 Groq 地圖連結解析；worker/ai/placeSchedule.mjs 為 AI 排程驗證與公開資料快取；worker/ai/groq.mjs 呼叫模型。 |
| 分帳 | src/features/split/SplitPanel.tsx、ExpenseEditor.tsx 與 splitService.ts 處理帳本、支出及權限。舊河內本機預算位於 src/features/budget/。 |
| 驗收與發布 | tests/trip.spec.ts 為 Playwright 基本回歸；tests/batch-place.check.mjs 驗批次；tests/ux04b.check.mjs 驗單筆；tests/ai-import-worker.check.mjs 驗 Worker。部署入口為 .github/workflows/deploy.yml、worker/wrangler.toml。 |

- 旅程狀態以 Firestore 為準；資料修改沿用既有 revision 檢查、角色和活動紀錄。AI 結果先預覽再套用。
- 日期、ID、原始地名與連結須向後相容。旅程與地點寫入沿同一交易，取消預覽不寫入。
- 模擬資料使用 demo-hanoi，正式資料與憑證依當次授權。驗收紀錄寫版本、環境、測試結果與未測範圍。
- UI 依 docs/DESIGN.md，使用繁體中文和 Misty Forest 元件。靜態資產使用 import.meta.env.BASE_URL。
