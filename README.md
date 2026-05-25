# GhostMarket Escrow

Decentralized P2P marketplace escrow on Solana. Anchor program for safe USDC trades between strangers.

## Что делает контракт

```
buyer ── pays USDC ──► [escrow vault PDA] ◄── PDA authority
                              │
                              ├─ buyer confirms (after ship) ─► seller gets USDC, treasury gets fee
                              ├─ 14d timeout                  ─► buyer gets full refund
                              └─ both agree                   ─► cancel before ship, full refund
```

- Деньги покупателя замораживаются в `vault` — token account, authority которого сам PDA эскроу.
- Никто кроме программы не может тронуть vault. Даже админ.
- 4 финальных состояния: `Completed`, `Refunded` (timeout), `Cancelled`, и одно промежуточное `Shipped`.
- `confirm_received` валиден **только после** `mark_shipped` — buyer не может «отдать» деньги до отправки.

## Структура

```
ghostmarket-escrow/
├── Anchor.toml
├── Cargo.toml
├── package.json
├── tsconfig.json
├── programs/ghostmarket-escrow/
│   ├── Cargo.toml
│   └── src/
│       ├── lib.rs                       # точка входа, declare_id!, #[program]
│       ├── constants.rs                 # seeds, лимиты, default-значения
│       ├── errors.rs                    # все custom errors
│       ├── state.rs                     # Config, Escrow, EscrowStatus, events
│       └── instructions/
│           ├── mod.rs
│           ├── initialize_config.rs
│           ├── update_config.rs
│           ├── propose_admin.rs         # 2-step admin transfer (proposal)
│           ├── accept_admin.rs          # 2-step admin transfer (accept)
│           ├── cancel_admin_transfer.rs # отмена pending admin transfer
│           ├── create_escrow.rs         # buyer pays, vault создаётся
│           ├── mark_shipped.rs          # seller фиксирует tracking_hash
│           ├── confirm_received.rs      # buyer ОК → seller paid + fee → treasury
│           ├── claim_timeout.rs         # после timeout → buyer refund
│           └── cancel_before_ship.rs    # buyer/seller отмена до отправки
└── tests/
    └── ghostmarket-escrow.ts            # 19 тестов: happy path, все reject-кейсы,
                                         # vault-dust griefing, admin transfer
```

## Инструкции (10 штук)

| Инструкция | Доступ | Что делает |
|---|---|---|
| `initialize_config(fee_bps, timeout, treasury?)` | любой signer (становится admin) | создаёт `Config` PDA |
| `update_config(fee_bps?, timeout?, treasury?, paused?)` | admin | меняет параметры, emit `ConfigUpdated` |
| `propose_admin(new_admin)` | admin | запускает 2-step передачу прав |
| `accept_admin()` | proposed admin | подтверждает передачу |
| `cancel_admin_transfer()` | admin | отменяет pending proposal |
| `create_escrow(listing_id, amount)` | buyer | замораживает `amount + fee` в vault |
| `mark_shipped(tracking_hash)` | seller | переводит escrow в `Shipped` |
| `confirm_received()` | buyer (только после `Shipped`) | seller получает amount, treasury — fee |
| `claim_timeout()` | buyer (после `timeout_at`) | полный refund buyer-у |
| `cancel_before_ship()` | buyer + seller (2 подписи если seller инициирует) | refund до отправки |

## Установка и сборка

### Зависимости

- **Rust 1.79+** (для `cmov 0.5.3` нужна фича `edition2024`). Лучший способ — `rustup`.
- **Solana / Agave CLI 1.18+** (тестировалось на `agave-validator 3.1.13`).
- **Anchor 0.30.1** (`avm install 0.30.1 && avm use 0.30.1`).
- **Node.js 18+** и **yarn** (или `corepack enable && corepack prepare yarn@stable --activate`).

### Локальная сборка и тесты

```bash
cd ghostmarket-escrow
yarn install

solana-keygen new -o ~/.config/solana/id.json

# Если в системе стоит anchor через homebrew, явно используйте avm-версию:
export PATH="$HOME/.avm/bin:$PATH"
anchor --version   # должно быть 0.30.1

anchor build
anchor keys sync   # синхронизирует declare_id! с keypair-ом из target/deploy/
anchor test
```

`anchor test` поднимает локальный валидатор, деплоит программу и прогоняет **19 тестов**:

**Базовый flow**
1. `initializes config` — создание Config PDA, явный treasury
2. `happy path` — pay → ship → confirm → seller получил, treasury получил комиссию
3. `rejects self-purchase` — buyer == seller отклоняется
4. `rejects mark_shipped from non-seller` — атакующий не может отметить отправку
5. `rejects confirm_received from non-buyer` — атакующий не может подтвердить
6. `buyer can cancel before ship` — отмена до отправки → полный возврат
7. `cannot cancel after seller ships` — после shipped отмена невозможна
8. `admin can pause/unpause` + `non-admin cannot update config`

**Security regression (после аудита v1.1)**
9. `rejects confirm_received before mark_shipped` (M2)
10. `rejects treasury = zero pubkey on update`
11. `cancel still works when attacker funds the vault with dust` (C1 dust griefing)
12. `confirm still works with dust; excess flows to treasury` (C1)

**Admin transfer (H1)**
13. `non-admin cannot propose`
14. `rejects self-proposal and zero pubkey`
15. `non-proposed cannot accept`
16. `cannot accept when there is no pending transfer`
17. `happy path: propose → accept rotates admin and clears pending`
18. `admin can cancel a pending transfer`

### Замечания по окружению

- macOS + Docker: Docker занимает дефолтный gossip-порт 8000. В `Anchor.toml` уже прописаны `bind_address`, `gossip_port=18001` и `dynamic_port_range` для `solana-test-validator` под Agave 3.x.
- Homebrew-anchor (`1.0.1`) несовместим с проектом — используйте avm-версию (`0.30.1`).

### Деплой на devnet

```bash
solana config set --url devnet
solana airdrop 2

anchor build
anchor deploy --provider.cluster devnet

# инициализация (один раз)
# USDC на devnet: EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
ts-node migrations/initialize.ts
```

## Параметры по умолчанию

| Параметр | Значение | Где менять |
|---|---|---|
| Комиссия | 800 bps = 8% | `update_config(fee_bps=...)` |
| Timeout | 14 дней | `update_config(timeout_seconds=...)` |
| Max fee | 1500 bps = 15% | константа в `constants.rs` |
| Min/max timeout | 1d / 60d | константа в `constants.rs` |
| Token | USDC (или любой SPL mint) | `initialize_config(payment_mint=...)` |
| Treasury | передаётся в `initialize_config(treasury=...)` (default = admin) | `update_config(treasury=...)` или `initialize_config` |

## Security audit fixes (v1.1)

Программа прошла внутренний аудит, по итогам устранены следующие проблемы:

| ID | Severity | Проблема | Фикс |
|---|---|---|---|
| **C1** | Critical | **Vault-dust griefing**: атакующий мог отправить 1 base-unit USDC на детерминированный адрес vault PDA, после чего `close_account` падал на ненулевом остатке и эскроу замерзал навсегда. | `confirm_received` / `claim_timeout` / `cancel_before_ship` читают **актуальный** `vault.amount` и переводят его целиком (seller получает `escrow.amount`, дельта уходит в treasury / buyer). |
| **H1** | High | Нет передачи admin-роли — потеря ключа = заморозка конфига. | Добавлены `propose_admin` + `accept_admin` + `cancel_admin_transfer` (2-step, с защитой от zero/self proposals). |
| **H2** | High | `Access violation in stack frame 5` на Agave 3.x — переполнение BPF-стека при десериализации `Accounts`. | `config` / `escrow` / `vault` / `payment_mint` / `*_token_account` обёрнуты в `Box<Account<...>>` в 4 инструкциях. |
| **M1** | Med | `confirm_received` не писал `status = Completed` / `finalized_at` перед `close`. | Поля выставляются явно, согласовано с `claim_timeout` / `cancel_before_ship`. |
| **M2** | Med | `confirm_received` разрешал статус `Pending` — buyer мог «отдать» деньги до `mark_shipped` (social attack). | Требуется `status == Shipped`. |
| **L1** | Low | `ambiguous glob re-exports` warning из-за общего имени `handler` в каждом модуле. | Все `handler` помечены `pub(crate)`. |
| **L2** | Low | `EscrowRefunded` не содержал `initiator` и реальную сумму с учётом dust. | Поля `initiator: Pubkey` и фактический `amount` добавлены. |
| **L3** | Low | `treasury` по умолчанию = admin без возможности задать иначе на init. | `initialize_config` принимает `treasury: Option<Pubkey>`. Также явный запрет `Pubkey::default()` в init/update. |

Дополнительно: `update_config` теперь эмитит `ConfigUpdated` event с флагами `*_changed`.

## Что НЕ закрыто (известные ограничения v1)

- **Нет арбитража**: только timeout или согласие сторон. Споры — в v2.
- **Buyer может dodge** через `claim_timeout` даже если посылка реально доставлена (например, claim на 14-й день, посылка идёт 7 дней). By design v1.
- **Buyer платит rent** за ATA seller-а и treasury-а в `confirm_received` (`init_if_needed`, payer = buyer). До ~4 mSOL × курс за первый эскроу нового продавца. UX-задача для v2.
- **Admin может сменить treasury** через `update_config` — комиссии направятся новому адресу. By design (admin power).
- **Tracking_hash** — `sha256(track_number)`, реальный трек off-chain и шарится через чат.
- **Один payment_mint на marketplace** — multi-token в v2.
- **`cancel_before_ship` требует две подписи** (signer + buyer_signer_payer): если seller инициирует, buyer тоже должен подписать. Защита от форс-cancel.

## Frontend (`frontend/`)

В корне репо лежит React-фронтенд, целиком работающий с программой через Anchor IDL.

**Стек:** Vite 8 + React 19 + TypeScript + Tailwind v4 + `@solana/wallet-adapter-react` + `@coral-xyz/anchor`.

**Что умеет:**

- Подключение Phantom / Solflare; переключение `localnet` / `devnet` / `mainnet-beta`.
- Чтение Config PDA (live), показ admin / pending / treasury / fee / timeout / counters.
- `initialize_config` через UI (если PDA не существует).
- **Trades**: создать escrow (buyer), список своих/всех escrow с фильтрами по статусу, роли (buyer/seller), counterparty, текстовому поиску, сортировкой по дате/сумме и пагинацией.
  - Контекстные кнопки: `mark_shipped`, `confirm_received`, `claim_timeout`, `cancel_before_ship` — появляются только когда применимы по статусу и роли.
- **Admin** (виден только текущему admin / pending admin):
  - Treasury ATA + текущий баланс комиссий (читается напрямую из SPL ATA, отдельной `withdraw_fees` инструкции нет — treasury владеет ATA и тратит токены любым SPL-tx).
  - `update_config` (fee, timeout, treasury, paused) + быстрый toggle Pause/Unpause.
  - Двухшаговая передача admin: `propose_admin` → `accept_admin` (или `cancel_admin_transfer` со стороны текущего admin).
- **Events**: последние 100 транзакций программы парсятся через `EventParser`, показывается история всех событий (`EscrowCreated`, `EscrowShipped`, `EscrowCompleted`, `EscrowRefunded`, `ConfigUpdated`, `AdminTransfer*`) с фильтром по типу.

**Запуск:**

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173 (или 5174 если занят)
npm run build        # prod-сборка → dist/
```

IDL и типы лежат в `frontend/src/idl/` (копируются из `target/idl/` и `target/types/` после `anchor build`).

## Что дальше (роадмап)

- [ ] Индексер на Helius webhooks → Postgres → GraphQL (replace polling)
- [ ] TS SDK (`@ghostmarket/sdk`) — выделить `frontend/src/program/*` в отдельный npm пакет
- [ ] Listing-каталог в UI (off-chain метаданные, IPFS / Arweave)
- [ ] Pre-flight баланс/ATA проверки + автоматический airdrop SOL для rent на devnet
- [ ] **v2:** споры (бондированные арбитры)
- [ ] **v2:** $GHOST токен и стейкинг
- [ ] **v2:** multi-token marketplace
