# 存股看盤

手機用的公開網頁：看自選股、記持股、排預計買進、算賺賠與股利，並依配息月份列出台股 ETF。買賣紀錄只存在使用者自己的瀏覽器。

## 自動更新

`.github/workflows/update.yml` 在平日台灣時間 17:17 與 21:43 各整理一次資料，再更新網站（GitHub 忙碌時可能延後）。任何來源失敗就不更新，網站維持上一次的內容。推送到 `main` 也會重新發佈網站。

報價來自鉅亨網，股利與收盤價來自證交所與櫃買中心，僅供記帳參考，不是投資建議。

## 執行（需要 Node.js 24，不用安裝套件）

更新資料：

    node scripts/build-data.mjs

執行測試：

    node --test scripts/test.mjs scripts/test-web.mjs

看網頁（不能直接雙擊 HTML，會讀不到資料檔）：

    python -m http.server 5191 --bind 127.0.0.1

再打開 http://localhost:5191/

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 網頁本體：看板、股利、ETF 三個分頁 |
| `icon-180.png` | 加到手機主畫面用的圖示 |
| `sw.js` | 只用來顯示到價通知，不快取檔案 |
| `scripts/test-web.mjs` | 網頁計算測試：手續費、交易稅、賺賠、股利、匯入 |
| `scripts/try-on-phone.mjs` | 讓同一個 Wi-Fi 的手機試用，只提供網頁需要的檔案 |
| `scripts/build-data.mjs` | 抓證交所與櫃買中心公開資料，產生下面三個檔案 |
| `scripts/rules.mjs` | 計算規則：日期、配息頻率、月份組、合併公告 |
| `scripts/test.mjs` | 規則測試，不連網 |
| `data/stocks.json` | 股票代號 → `n` 名稱、`m` 市場、`p` 收盤價、`d` 收盤日、`e` 是 ETF |
| `data/dividends.json` | 近 400 天配息與已公告的未來配息：`[除息日, 每股股利, 發放日, 除息前收盤價]`；`kinds` 配息頻率；`next` 推估的下次除息 |
| `data/etf.json` | ETF 分組：`k` 頻率、`q` 季配月份組、`g` 推估、`d` 最近除息日、`v` 最近每股股利 |

沒有的資料是 `null` 或空字串，網頁顯示 `--`。

休市日寫在 `index.html` 的 `CLOSED`，目前只有 2027 年，每年要補下一年。
