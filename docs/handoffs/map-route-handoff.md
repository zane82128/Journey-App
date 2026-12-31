# 每日行程地圖路線 — 交接規格

PO 於 2027-01-01 核准。原型：docs/handoffs/map-route-prototype.html（功能規格，非視覺上限；Developer 用 UI/UX skill 設計版面，可做得比原型好）。

## 定案
- A+B 都做：app 內地圖預覽（看動線）＋跳轉 Google Maps 路線（真導航）。
- 地圖預設關閉，使用者自己打開；開關狀態 localStorage 記住。
- 關閉時地圖與 Google Maps 按鈕一起收掉，只剩行程列表；地圖元件不掛載、不載圖磚，效能與現況相同。

## A：跳轉 Google Maps
- 按鈕「在 Google Maps 看今日路線」，組 directions URL 新分頁開啟：
  https://www.google.com/maps/dir/?api=1&origin=<第一站>&destination=<最後一站>&waypoints=<中間站以 | 串接>
- 站點依當天時間排序（PD-01）；地址文字 URL encode。
- waypoints 上限約 9 個，超過截斷並提示。
- 無地址的行程跳過該站；全天無地址時按鈕禁用並講原因。

## B：app 內地圖預覽
- Leaflet + OpenStreetMap 免費圖磚（不用 API key，維持免費原則），lazy load，第一次打開才載。
- 編號標記各站、直線連接、每段中點固定大小方向箭頭（不隨路段長短縮放、不遮地圖）。
- 行程新增/刪除/排序/切換 Day 即時 re-render；箭頭方向同步。
- 地圖預設鎖定拖曳、點一下啟用，避免手機滑頁誤觸；高度算入底部導航不遮按鈕。
- 提示文字：「箭頭為行進方向・直線連接示意，實際道路以 Google Maps 為準」。

## 座標前提（先盤點）
- 現行行程存 Maps 連結。A 需要地址文字，B 需要座標。
- Leader 先盤點現有資料：加入地點/倉庫排入時是否已存地址或座標；不足則在加入流程順手存（連結轉址解析座標或地址 geocode），舊資料缺座標的站點地圖上跳過並標示，不要硬猜位置。
- 不要重蹈「加入地點」半成品：解析失敗就明示無座標、該站不畫，不擋其他功能。

## 驗收
- 預設關閉、打開即時渲染、狀態記住；關閉時無地圖請求。
- Day 切換、刪除、排序後編號/箭頭/Google Maps URL 同步正確。
- Playwright 360×800 與 390×844 截圖；waypoints 超限與無地址情境有提示。
