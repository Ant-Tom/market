# GhostMarket Escrow — Web UI

React-фронтенд для Anchor-программы `ghostmarket-escrow` ([../README.md](../README.md)).

## Стек

- **Vite 8** + **React 19** + **TypeScript**
- **Tailwind v4** (через `@tailwindcss/vite`)
- **@solana/wallet-adapter-react** (+ `react-ui` + Phantom/Solflare adapters)
- **@coral-xyz/anchor** (типизированный клиент из IDL)
- `react-hot-toast` для уведомлений

## Запуск

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # prod → dist/ (~820 KB JS + ~18 KB CSS)
npm run lint
```

Переключатель кластера в шапке: **localnet** (`http://127.0.0.1:8899`), **devnet**, **mainnet-beta**.

## Структура

```
src/
├── main.tsx                 # entry, инжект Buffer/process polyfills и wallet-adapter CSS
├── polyfills.ts             # globalThis.{Buffer, global, process} — нужны Solana SDK
├── index.css                # Tailwind + кастомизация wallet-adapter кнопок
├── App.tsx                  # WalletProvider + Layout + Dashboard + Toaster
│
├── wallet/
│   ├── WalletProvider.tsx   # ConnectionProvider + WalletProvider + WalletModalProvider
│   └── clusterStore.ts      # localStorage-backed cluster store с useSyncExternalStore
│
├── program/
│   ├── program.ts           # PROGRAM_ID, PDA helpers, useAnchorProgram() / useReadonlyProgram()
│   └── escrow.ts            # обёртки над всеми 10 инструкциями + типы статусов
│
├── idl/
│   ├── ghostmarket_escrow.json     # копия из ../target/idl/
│   └── ghostmarket_escrow.ts       # копия из ../target/types/
│
├── components/
│   ├── Layout.tsx           # header, footer, ClusterSelector, WalletMultiButton
│   └── Card.tsx             # Card / Field / Pill дизайн-система
│
└── pages/
    ├── Dashboard.tsx        # tabs: Trades / Admin / Events
    ├── ConfigPanel.tsx      # чтение Config + initialize_config форма (если не существует)
    ├── CreateEscrowForm.tsx # buyer flow: pick seller, listing_id, amount → create_escrow
    ├── EscrowList.tsx       # таблица escrow с фильтрами (статус/роль/counterparty/search) и пагинацией
    ├── AdminPanel.tsx       # treasury balance, update_config, pause toggle, 2-step admin transfer
    └── EventsHistory.tsx    # парсит последние 100 tx программы через EventParser
```

## Обновление IDL после изменений в программе

```bash
cd ..
anchor build
cp target/idl/ghostmarket_escrow.json   frontend/src/idl/
cp target/types/ghostmarket_escrow.ts   frontend/src/idl/
```

Тип `GhostmarketEscrow` и discriminators обновятся автоматически.

## Полифиллы

Solana SDK ссылается на Node-глобалы (`Buffer`, `global`, `process`). Файл `src/polyfills.ts` импортируется **первой строкой** в `main.tsx` и инжектит их в `globalThis` **до** загрузки любого Solana-кода.

CSS wallet-adapter содержит `@import url('…DM Sans…')` в середине файла, что нарушает порядок CSS-imports и роняет PostCSS/Tailwind v4. Поэтому он подключается через `?raw` и инжектится в `<style>` тег вручную (см. `main.tsx`).

## Известные ограничения

- `cancel_before_ship` со стороны seller требует 2 подписи (buyer тоже). UI сейчас подписывает только текущим кошельком — кнопка отрабатывает только когда buyer == текущий wallet. Multi-sig flow — отдельная задача.
- Events history дёргает `getSignaturesForAddress` и `getTransaction` для каждой подписи — на mainnet/devnet можно упереться в rate-limit RPC. Для прод-индексации — Helius webhooks → backend.
- ATA баланс treasury показывается **только если ATA уже создан** (создаётся автоматически на первом `confirm_received`).
- Нет автоматического airdrop SOL/USDC для devnet — нужно самому пополнить кошелёк.

## Скрипты

| Команда | Что делает |
|---|---|
| `npm run dev` | Vite dev-server с HMR |
| `npm run build` | `tsc -b && vite build` → `dist/` |
| `npm run preview` | сервер для `dist/` |
| `npm run lint` | ESLint |
