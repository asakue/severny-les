# −34° · Северный лес

Форк [imperatoranton/severny-les](https://github.com/imperatoranton/severny-les) (оригинальный автор — **imperatoranton** / [@mamon.xx](https://www.instagram.com/mamon.xx)).

Онлайн-версия: https://asakue.github.io/severny-les/

## Что улучшено
- Переход с монолитного `minus-34.html` (9,2 МБ) на модульную сборку **Vite** — стартовый бандл уменьшен до ~1,6 МБ, `Three.js` вынесен в отдельный чанк.
- Убраны Base64-данные из кода: аудио переведено в OGG/Opus + M4A, панель магнитолы Pioneer — в `pioneer-face.glb`, 249 флагов стран — в спрайт `flags.webp`, удалён неиспользуемый `<audio id="sound">`.
- Отключены `preserveDrawingBuffer` и `alpha` на канвасе (с сохранением прозрачного RGBA-буфера салона), добавлен early-out в motion blur `FX_SHADER`.
- Текстуры стекла (`field`, `slushMap`) масштабируются под уровень графики.
- Объединена статичная геометрия салона (`mergeStaticCabinMeshes`), включены depth-батчи салона на мобильных.
- Оптимизированы LOD-деревья (`makeGrove`): безопасный лимит инстансов и без `scene.add/remove` каждый кадр.
- Исправлен сброс слотов фонарей в `updateShadows2`, добавлены обработчики `webglcontextlost`/`webglcontextrestored`, кэширование DOM и проверка изменений в `refresh()`.
- Объёмный туман перенесён в half-res post-process с bilateral upsample.
- `makeMeter()` переведён на 1/8 downsample-буфер вместо цикла `135×22`.
- Переключение режимов больше не вызывает `forceContextLoss()` — переиспользуется один `WebGLRenderer` с очисткой GPU-ресурсов.
- Декодирование аудио и GLB вынесено в фоновую предзагрузку.

## Что добавлено
- **Авто-качество (DRS)** в меню паузы.
- **Призрак рекорда (Ghost Car)** с габаритами/фарами и дельтой времени в HUD.
- **5 пресетов погоды и времени суток** (влияют на свет, туман, снег и сцепление).
- **4 автомобиля с разным приводом**: `325i E30 (RWD)`, `Ur-Quattro (AWD)`, `Rallye 16V (FWD)` и **`ВАЗ-2101 «Копейка» (RWD · 4КПП)`**.
- **Карельские деревни и советские АЗС вдоль трассы** (деревянные дома с освещёнными окнами, заборами, указателями «СОСНОВКА», «ЛАМБА», «ШУЯ», «КЕДРОВО» и заправками с колонками А-76 / АИ-93; вкл./выкл. в меню паузы).
- **Ручное переключение передач** (`Ctrl` вниз / `Shift` вверх с возвратом к автомату через ~3,6 с) и **накопительный одометр** (`localStorage`).
- **5 пресетов погоды и времени суток** (лунная ясность с гало и сиянием, метель с косым снегом и порывами ветра, оттепель с блеском наледи и мокрым стеклом, арктические сумерки).
- **Мгновенный трагичный экран аварии** (резкий уход в чёрный экран с доигрыванием удара и пошаговым появлением текста).
- **Голосовой штурман под язык игры** (`C`): 200 раллийных Opus OGG клипов на 8 языках (`ru`, `en`, `de`, `fr`, `es`, `pt`, `ar`, `zh`; для `ja` — резервный `speechSynthesis`).
- **Ралли дня** по дате UTC с локальной таблицей рекордов.
- **Поддержка SoundCloud в магнитоле Pioneer** (`O`): SoundCloud Widget API + oEmbed, авто-запрос захвата аудио вкладки (`getDisplayMedia` с `preferCurrentTab`) для работы сабвуфера/EQ салона в Chrome/Edge.
- **Фоторежим** (`F12` / пауза): живое боке, фокус, крен и сохранение PNG.
- **PWA** (`manifest.webmanifest`, `sw.js`, оффлайн-кэш) и адаптер для веб-порталов (`src/game/portal.js`).
- **Поддержка игровых рулей и вибрации** (Gamepad Haptics API).

## Благодарности и источники
- **Базовая игра и трасса:** [imperatoranton/severny-les](https://github.com/imperatoranton/severny-les) (**imperatoranton**).
- **ВАЗ-2101 «Копейка», карельские деревни, советские АЗС, ручная КПП (`Ctrl`/`Shift`) и накопительный одометр:** адаптировано из [PR #2 («добавил «Копейку» ВАЗ-2101 на зимних дорогах Карелии»)](https://github.com/imperatoranton/severny-les/pull/2) (коммит `c5b2475`, автор — [**@GitPolyakoff**](https://github.com/GitPolyakoff)). Полная версия с пересобранным салоном ВАЗ-2101 находится в том же PR (`kopeyka/index.html`).
- **Текстуры построек (CC0, Poly Haven)**, использованные @GitPolyakoff в PR #2: [Weathered Brown Planks](https://polyhaven.com/a/weathered_brown_planks), [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02), [Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02) (а также [Wood Table 001](https://polyhaven.com/a/wood_table_001) в оригинальном салоне PR #2).
