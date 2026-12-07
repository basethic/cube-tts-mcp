# Обновяване от 0.5.7 към 0.5.8

Версия 0.5.8 е малък production hotfix. Audio cleanup алгоритъмът от 0.5.7 **не се променя**.

## Какво се променя

Само при `mode: "isolated_word"` се добавят два валидирани voice fallback случая:

- поискан `isabella` + `they` -> реален синтез с `lewis`;
- поискан `isabella` + `its` -> реален синтез с `lewis`.

Причината е повторяем production listening QA:

- `they / Isabella` даде стабилен остатъчен `breath_end` в 5/5 независими генерации;
- `its / Isabella` даде стабилен начален артефакт, възприеман като `inits`, в 5/5 независими генерации;
- `Lewis` беше човешки одобрен като чист и за двата проблемни случая.

Fallback не се прилага в `normal` mode и не се прилага за други думи или гласове.

## QA report

При всеки item report-ът вече записва:

- `requested_voice`
- `requested_voice_label`
- `actual_voice`
- `actual_voice_label`
- `voice_fallback_applied`
- `fallback_reason`

Съществуващите `voice` и `voice_label` показват **реално използвания** глас.

## Инсталация

1. Направи backup на текущата директория на TTS приложението.
2. Не изтривай `.env`, `.htaccess`, `node_modules/`, `var/` или OAuth state/configuration.
3. Разархивирай install ZIP-а върху приложната директория и замени файловете от пакета.
4. Няма нови npm зависимости; `npm install` не е нужен, ако 0.5.7 вече работи.
5. Рестартирай Node/Passenger приложението по обичайния начин.
6. Провери `/health`; очакваната версия е `0.5.8`.
7. Пусни MCP smoke batch с `they`, `its` и една непроблемна дума, например `we`, с поискан Isabella и `mode: "isolated_word"`.
8. В `tts-generation-report.json` провери:
   - `they`: requested Isabella, actual Lewis, fallback applied;
   - `its`: requested Isabella, actual Lewis, fallback applied;
   - `we`: requested Isabella, actual Isabella, no fallback.
9. Направи човешко прослушване. `technical_generation_complete` не е listening approval.

## Rollback

Върни файловете от backup на 0.5.7 и рестартирай приложението. Няма промяна на persistent data format.
