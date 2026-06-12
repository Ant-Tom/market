# GhostMarket Escrow

Decentralized P2P marketplace escrow on Solana. Anchor program for safe USDC trades between strangers.

Program ID: `Gi8mcXHczfJYM1vKVSxtey5b4A7qZoYGhBKjvVHCNYUp`

## Что делает контракт

```
buyer ── pays USDC + fee ──► [escrow vault PDA] ◄── PDA authority
                                    │
        Pending ────────────────────┤
        ├─ buyer cancels          ─► full refund (Cancelled)
        ├─ timeout, не отгружено  ─► buyer claims full refund (Refunded)
        └─ seller ships           ─► Shipped, окно подтверждения = timeout_seconds
                                    │
        Shipped ────────────────────┤
        ├─ buyer confirms         ─► seller paid, fee → treasury (Completed)
        ├─ окно истекло           ─► seller claims payment (Completed)
        └─ buyer opens dispute    ─► Disputed (в пределах окна)
                                    │
        Disputed ───────────────────┤
        └─ admin-арбитр решает    ─► refund buyer ИЛИ release seller
```

- Деньги покупателя (сумма + комиссия) замораживаются в `vault` — token account, authority которого сам PDA эскроу. Никто кроме программы не может тронуть vault.
- После отгрузки `timeout_at` сбрасывается: у покупателя есть полное окно `timeout_seconds`, чтобы подтвердить получение или открыть спор. Если он молчит — продавец забирает оплату сам (`claim_shipped`). Покупатель **не может** вернуть деньги по таймауту после отгрузки — это закрывает кражу «получил товар и дождался refund-а».
- Продавец **не может** отметить отгрузку после дедлайна — это закрывает фронтран возврата покупателя.
- Спорные случаи (фейковый трек, товар не дошёл) решает админ-арбитр через `resolve_dispute`. Открытый спор блокирует выплату продавцу.
- `initialize_config` может вызвать только upgrade authority программы — конфиг нельзя «угнать» фронтраном после деплоя.

## Инструкции

| Инструкция | Кто подписывает | Условия | Результат |
|---|---|---|---|
| `initialize_config` | upgrade authority | один раз | Config PDA: admin, treasury, mint, fee, timeout |
| `update_config` | admin | — | fee / timeout / treasury / paused |
| `create_escrow` | buyer | not paused, amount > 0, buyer ≠ seller | vault пополнен на amount + fee |
| `cancel_before_ship` | buyer | status = Pending | полный возврат, аккаунты закрыты |
| `claim_timeout` | buyer | Pending, now ≥ timeout_at | полный возврат (продавец не отгрузил) |
| `mark_shipped` | seller | Pending, now < timeout_at | Shipped, timeout_at = now + timeout_seconds |
| `confirm_received` | buyer | Pending или Shipped | seller paid, fee → treasury |
| `claim_shipped` | seller | Shipped, now ≥ timeout_at | seller paid, fee → treasury |
| `open_dispute` | buyer | Shipped, now < timeout_at | Disputed, claim_shipped заблокирован |
| `resolve_dispute` | admin | Disputed | refund_buyer=true → всё покупателю; false → оплата продавцу, fee → treasury |

Рента закрытых escrow/vault аккаунтов всегда возвращается покупателю (он платил за их создание).

## Структура

```
market/
├── Anchor.toml
├── Cargo.toml
├── package.json
├── programs/ghostmarket-escrow/
│   ├── Cargo.toml
│   └── src/
│       ├── lib.rs                  # точка входа, declare_id!, #[program]
│       ├── constants.rs            # seeds, лимиты, default-значения
│       ├── errors.rs               # все custom errors
│       ├── state.rs                # Config, Escrow, EscrowStatus, events
│       └── instructions/
│           ├── mod.rs
│           ├── initialize_config.rs  # только upgrade authority
│           ├── update_config.rs
│           ├── create_escrow.rs      # buyer pays, vault создаётся
│           ├── mark_shipped.rs       # seller фиксирует tracking_hash, сдвигает окно
│           ├── confirm_received.rs   # buyer ОК → seller paid + fee → treasury
│           ├── claim_shipped.rs      # auto-release продавцу после окна
│           ├── claim_timeout.rs      # refund, если seller не отгрузил
│           ├── cancel_before_ship.rs # buyer отменяет до отправки
│           ├── open_dispute.rs       # buyer открывает спор в окне
│           └── resolve_dispute.rs    # admin-арбитр закрывает спор
├── app/                            # React-фронт (Vite), IDL в app/src/idl/
└── tests/
    └── ghostmarket-escrow.ts       # 13 интеграционных тестов
```

## Установка и сборка

### Зависимости

- **Rust 1.79+** (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`)
- Solana CLI / Agave (`sh -c "$(curl -sSfL https://release.solana.com/stable/install)"`)
- Anchor 0.30.1 (`cargo install --git https://github.com/coral-xyz/anchor avm --locked && avm install 0.30.1 && avm use 0.30.1`)
- Node.js 18+ и yarn

### Локальная сборка и тесты

```bash
yarn install
anchor build
anchor test --provider.cluster localnet
```

`anchor test` поднимает локальный валидатор и прогоняет 13 тестов: happy path, все проверки доступа (не-seller / не-buyer / не-admin), отмена и возвраты, защита от refund-а после отгрузки, ранний `claim_shipped`, оба исхода спора, pause.

Нюансы тестового окружения (уже настроены в `Anchor.toml`):

- `[[test.genesis]] upgradeable = true` — обязательно: `initialize_config` проверяет upgrade authority, а по умолчанию genesis грузит программу non-upgradeable.
- `bind_address = "127.0.0.1"` — Agave 3.x падает на дефолтном `0.0.0.0`.

### Деплой на devnet

```bash
solana config set --url devnet
solana balance   # нужно ~4 SOL за ренту бинаря (~525 KB)

anchor build
anchor deploy --provider.cluster devnet
```

После деплоя — однократная инициализация **с того же кошелька** (он upgrade authority): `initialize_config(fee_bps, timeout_seconds)` с нужным SPL mint (USDC devnet: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`), затем при необходимости `update_config` для выноса treasury на отдельный ключ.

## Параметры по умолчанию

| Параметр | Значение | Где менять |
|---|---|---|
| Комиссия | 800 bps = 8% | `update_config(fee_bps=...)` |
| Timeout / окно подтверждения | 14 дней | `update_config(timeout_seconds=...)` |
| Max fee | 1500 bps = 15% | константа в `constants.rs` |
| Min/max timeout | 1d / 60d | константа в `constants.rs` |
| Token | USDC (или любой SPL mint) | `initialize_config` |

## Модель безопасности

- **Покупатель защищён**: до отгрузки может отменить или вернуть всё по таймауту; после отгрузки имеет полное окно на подтверждение или спор.
- **Продавец защищён**: после отгрузки покупатель не может забрать refund по таймауту; если покупатель молчит — авто-release через `claim_shipped`.
- **Споры**: единственный, кто может перенаправить заблокированные средства, — админ, и только для эскроу в статусе `Disputed` (т.е. по явному запросу покупателя). Средства не-спорных эскроу админу недоступны; `pause` блокирует только создание новых.
- `tracking_hash` = `sha256(track_number)`: реальный трек хранится off-chain и служит доказательством при споре.
- Один `payment_mint` на весь маркетплейс (хранится в Config). Мульти-токен — в v2.
- В `resolve_dispute` ATA покупателя и казны должны существовать заранее (без `init_if_needed` из-за лимита стека BPF): создавайте их идемпотентно на стороне админки.

## Что дальше

- [ ] Индексер на Helius webhooks → Postgres → GraphQL
- [ ] TS SDK (`@ghostmarket/sdk`) с хелперами для фронта
- [ ] Подключить React-фронт (`app/`) к реальной программе
- [ ] IPFS-загрузка через web3.storage
- [ ] Бондированные/децентрализованные арбитры вместо одного админа (Phase 2)
- [ ] $GHOST токен и стейкинг (Phase 2)
