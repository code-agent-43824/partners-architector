# tests/

Проверки, которым нужен весь API вместе с базой: [e2e/](e2e/README.md) — смоук-набор `pnpm test:e2e`. Unit-тесты лежат рядом с кодом (`*.test.ts`), интеграционные тесты базы — там же (`*.integration.test.ts`), они запускаются при заданном `TEST_DATABASE_URL`.
