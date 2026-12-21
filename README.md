# −34° · Северный лес (Fork)

> **Это форк оригинального репозитория [`imperatoranton/severny-les`](https://github.com/imperatoranton/severny-les).**  
> Оригинальная игра «−34° · Ралли и спринт · v92 · Pioneer» создана автором **imperatoranton** ([@mamon.xx](https://www.instagram.com/mamon.xx)). Все права на оригинальный проект, визуальный стиль, физику, салон и шейдеры принадлежат оригинальному автору.

Этот форк переносит однофайловую сборку `minus-34.html` (9,19 МБ) в модульный проект **Vite**, устраняет узкие места рендера и памяти и добавляет новые возможности в меню паузы и магнитолу **Pioneer**.

---

## Что изменено в форке

### Этап 1. Архитектура и оптимизация FPS
- **Модульная сборка Vite + ES-модули**: `Three.js` вынесен в отдельный минифицированный чанк (`three`), удалён неиспользуемый `<audio id="sound">` (390 КБ), стартовый пакет HTML+CSS+JS снижен с **9 189 КБ до ~1 625 КБ**.
- **Вынесены Base64-ассеты**:
  - аудио переведено в **OGG/Opus** + **M4A** (`public/assets/audio/`);
  - 3D-панель магнитолы Pioneer — в **`pioneer-face.glb`** (`public/assets/models/`);
  - 249 флагов стран — в один спрайт **`flags.webp`** (`public/assets/`).
- **Исправления рендера и памяти**:
  - `preserveDrawingBuffer: false`, `alpha: false` (с `setClearColor(0, 0)` для закадрового RGBA-буфера салона);
  - early-out в motion blur `FX_SHADER`;
  - масштабирование текстур стекла `field`/`slushMap` пропорционально пресету качества;
  - объединение статичной геометрии салона (`mergeStaticCabinMeshes`) + включение `buildCabinDepthBatches` на мобильных;
  - безопасный лимит инстансов и удаление `scene.add/remove` на каждом кадре в `makeGrove`;
  - очистка устаревших слотов фонарей в `updateShadows2`, обработка `webglcontextlost`/`webglcontextrestored`, кэш DOM и dirty-checking в `refresh()`, асинхронная предзагрузка аудио и GLB.

### Этап 2. Графический пайплайн
- **Half-res объёмный туман** (`volFogTarget` + depth-aware bilateral upsample в отдельный `volFogOut` без WebGL2 feedback loop по `landscape.depthTexture`).
- **Ускоренный `makeMeter()`** через 1/8 downsample-буфер `meterDown` вместо цикла `135×22`.
- **Динамическое разрешение (DRS)** — «Авто-качество (DRS)» в меню паузы.
- **Переключение режимов без `forceContextLoss()`** — переиспользование одного `WebGLRenderer` с очисткой GPU-ресурсов.

### Этап 3. Геймплей (всё доступно в меню паузы, главный экран сохранён чистым)
- **Призрак рекорда (Ghost Car)** с записью заезда (10 Гц), габаритами/фарами в тумане и дельтой времени в HUD.
- **5 пресетов погоды и времени суток** (Ночь −34°, Лунная ясность, Метель, Оттепель · Лёд, Сумерки) с влиянием на освещение, туман, снег и сцепление.
- **3 автомобиля с разными типами привода** (`325i E30 · RWD`, `Ur-Quattro · AWD`, `Rallye 16V · FWD`).
- **Раллийный штурман под язык игры** (`C` — вкл./выкл.): 200 предзаписанных Opus OGG клипов с раллийной радио-эквализацией и компрессией на 8 языках (`ru`, `en`, `de`, `fr`, `es`, `pt`, `ar`, `zh`; для `ja` — резерв `speechSynthesis`). Загружается лениво только активный язык (~42–71 КБ).
- **Ралли дня** (детерминированный сид по дате UTC и локальная таблица рекордов).

### Этап 4. Экосистема и магнитола Pioneer
- **SoundCloud в магнитоле Pioneer** (`O`): поддержка ссылок на треки и плейлисты через официальный **SoundCloud Widget API** + **oEmbed**, сохранение в плейлисте IndexedDB, управление громкостью/перемоткой и отображение названия на 3D-экране магнитолы в салоне. *(Из-за ограничений cross-origin iframe, эквалайзер, акустика салона, сабвуфер и экспорт музыки в MP4 работают только для локальных аудиофайлов.)*
- **PWA** (`manifest.webmanifest`, `sw.js`, иконки) и оффлайн-кэш.
- **Адаптер под веб-порталы** (`base: "./"`, хуки `Playgama` / `Poki` / `CrazyGames` / `Yandex` в `src/game/portal.js`).
- **Фоторежим** (`F12` / кнопка в паузе, выход — `Escape` / `F12`): живое боке, фокус, крен, экспорт PNG.
- **Поддержка рулей и вибрации** (Gamepad Haptics API).

---

## Локальный запуск

```bash
npm install
npm run dev       # режим разработки
npm run build     # сборка в dist/
npm run preview   # локальный просмотр dist/
```

---

## Оригинал и использованные ресурсы

- **Оригинальная игра:** [`imperatoranton/severny-les`](https://github.com/imperatoranton/severny-les) (автор: **imperatoranton** / [@mamon.xx](https://www.instagram.com/mamon.xx)). Исходная лицензия в оригинальном репозитории не указана; все права на оригинальный код и контент сохраняются за автором.
- **Three.js** — MIT License.
- **flag-icons** — MIT License (упакованы в `public/assets/flags.webp`).
- **Голосовые пакеты штурмана** (подробнее в [`public/assets/codriver/ATTRIBUTION.txt`](public/assets/codriver/ATTRIBUTION.txt)):
  - `en`, `de`, `fr`, `es`, `zh`: [`Koenvh1/PacenotePal`](https://github.com/Koenvh1/PacenotePal) (MPL-2.0);
  - `ru`, `pt`, `ar`: сгенерированы офлайн с помощью Piper TTS (MIT) и [`rhasspy/piper-voices`](https://huggingface.co/rhasspy/piper-voices).
- **SoundCloud** — официальный Widget API и oEmbed (`w.soundcloud.com` / `soundcloud.com/oembed`).
