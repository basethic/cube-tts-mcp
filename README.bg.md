# Cube Local TTS Generator 0.5.8

Самостоятелен British English WAV генератор и отдалечен MCP инструмент за Cube.bg. Не използва OpenAI API или платена TTS услуга. Синтезът се изпълнява на инфраструктурата на Cube.bg с фиксиран Kokoro модел чрез `sherpa-onnx`.

## Основни възможности

- British English гласове `emma`, `isabella`, `george` и `lewis`;
- 24 kHz, mono, PCM16 WAV;
- server-side `isolated_word` режим за чисти еднословни учебни файлове;
- прозрачен validated voice fallback Isabella -> Lewis за isolated `they` и `its`, записан в QA report-а;
- начален и краен padding, нормализация и clipping проверка;
- отделен worker процес за всяка реплика;
- последователна опашка за щадене на shared hosting;
- асинхронни MCP задачи без дълга отворена HTTP заявка;
- защитено получаване на WAV и JSON байтове вътре в MCP отговора;
- подписани временни линкове за WAV, manifest и QA report;
- автоматично изчистване на стари задачи;
- cPanel/Passenger съвместим порт или socket;
- OAuth authorization-code flow с предпочитан CIMD публичен клиент, PKCE S256, DCR fallback и ограничена confidential-client съвместимост;
- запазен отделен административен Bearer token за терминални тестове;
- задължителен човешки listening QA преди H5P вграждане.

## Изисквания

- Linux x86_64;
- Node.js 20;
- npm достъп до `registry.npmjs.org` при първоначална инсталация;
- приблизително 200 MB за фиксираните runtime/model зависимости;
- HTTPS адрес за MCP връзка.

## Инсталиране в cPanel

Следвай `DEPLOY-CPANEL.md`. Основният startup файл е `app.js`.

## MCP инструменти

- `list_tts_voices` — налични British English гласове;
- `generate_tts_batch` — валидира manifest и поставя задачата в опашката;
- `get_tts_job` — връща статус, SHA-256, MCP resource URI и подписани временни линкове;
- `get_tts_artifact` — връща един WAV, manifest или QA report като вграден MCP ресурс, без отделно HTTP изтегляне.

## Автоматизирано получаване на файловете

След `technical_generation_complete` агентът трябва да извика `get_tts_artifact` поотделно за всеки WAV и за нужните JSON файлове. WAV байтовете се връщат като стандартен MCP binary resource (`blob` с base64 transport encoding), а JSON файловете — като UTF-8 text resource. Полето `sha256` е изчислено върху действително прочетените байтове и трябва да се провери преди H5P пакетиране.

Подписаните `/jobs/...` адреси се запазват за ръчно изтегляне и обратна съвместимост, но не са нужни за автоматизирания H5P процес. Максималният размер на един вграден артефакт е 8 MiB по подразбиране и може да се зададе чрез `CUBE_TTS_MCP_ARTIFACT_MAX_BYTES`.

## Manifest

| Поле | Стойност |
| --- | --- |
| `voice` | `emma`, `isabella`, `george` или `lewis` |
| `speed` | `0.75`–`1.25`, препоръчано `0.95` |
| `leading_padding_ms` | `0`–`1000`, препоръчано `120` |
| `trailing_padding_ms` | `0`–`1500`, препоръчано `350` |
| `target_peak_dbfs` | `-12`–`-1`, препоръчано `-3` |
| `items` | `1`–`100` реплики, общо до 20 000 знака |

Всеки item съдържа уникални `id`, `filename` и точния `text`. При нормална реплика завършвай текста с `.`, `?` или `!`.

### Еднословно аудио

За самостоятелна английска дума използвай:

```json
{
  "id": "book-v1",
  "filename": "book-v1.wav",
  "text": "book",
  "mode": "isolated_word"
}
```

Сървърът генерира единичната дума директно с крайна точка, без carrier реч. Версия 0.5.8 използва същия adaptive onset cleanup от 0.5.7 при свързан breath и отделен zero-crossing tail detector за част от крайните сибиланти. Ако има надеждна тиха граница, се запазва консервативното поведение; алгоритъмът не филтрира честотите и не обработва вътрешността на думата. Fade-in/fade-out са адаптивни според намерената граница. Крайният файл получава по подразбиране `60 ms` цифрова тишина в началото и `160 ms` в края.

`mode` може да бъде `normal` или `isolated_word`; по подразбиране е `normal`. `isolated_word` приема точно една английска лексикална единица, включително валидна дума с тире или апостроф.

## QA статус

Автоматичното завършване означава само `technical_generation_complete`. Провери чрез слушане целия текст, финалните звуци, интонацията, произношението, паузите и съвпадението с транскрипта.

## Сигурност

- ChatGPT се свързва чрез OAuth 2.1, CIMD и PKCE S256. DCR остава резервен метод.
- Публичните клиенти и CIMD винаги изискват PKCE S256.
- Предварително регистриран `client_secret_post` или `client_secret_basic` клиент може да работи без PKCE само с точен одобрен callback и задължителна client-secret проверка. Това е ограничен compatibility режим за Plugin Builder.
- CIMD `client_id` се приема само като HTTPS документ от разрешен произход, по подразбиране `https://chatgpt.com`.
- CIMD metadata се изтегля без redirects, с ограничение на времето и размера, и трябва да съдържа одобрен ChatGPT callback.
- OAuth access и refresh tokens са случайни, краткоживеещи/ротационни и се пазят само като SHA-256 отпечатъци.
- Терминалните MCP проверки могат да използват отделния административен Bearer token.
- OAuth redirect адресите по подразбиране са ограничени до `https://chatgpt.com`.
- Файловите линкове използват отделен HMAC подпис и изтичат автоматично.
- Вградените MCP артефакти са достъпни само чрез удостоверено `tools/call`, приемат само WAV и двата генерирани JSON файла и отхвърлят symlink и path traversal.
- Входните имена, пътища, размери и дължини се валидират.
- Тайни не се записват в tool results, URL адресите или QA отчетите.
- Не поставяй лични данни или тайни в lesson manifest.

## Статус

Версия `0.5.8` запазва audio cleanup алгоритъма от 0.5.7 и добавя прозрачен voice fallback само за валидираните isolated-word изключения `they` и `its`: ако е поискан Isabella, реалният синтез се прави с Lewis. QA report-ът записва `requested_voice`, `actual_voice`, `voice_fallback_applied` и `fallback_reason`. Normal mode, `get_tts_artifact`, OAuth, CIMD, DCR fallback-ът, административният Bearer token, подписаните линкове и безопасният `var/oauth/token-audit.jsonl` журнал са запазени.
