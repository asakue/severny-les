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
- **3 автомобиля с разным приводом**: `325i E30 (RWD)`, `Ur-Quattro (AWD)`, `Rallye 16V (FWD)`.
- **Голосовой штурман под язык игры** (`C`): 200 раллийных Opus OGG клипов на 8 языках (`ru`, `en`, `de`, `fr`, `es`, `pt`, `ar`, `zh`; для `ja` — резервный `speechSynthesis`).
- **Ралли дня** по дате UTC с локальной таблицей рекордов.
- **Поддержка SoundCloud в магнитоле Pioneer** (`O`): добавление треков и плейлистов по ссылке через SoundCloud Widget API + oEmbed с отображением названия на 3D-экране в салоне.
- **Фоторежим** (`F12` / пауза): живое боке, фокус, крен и сохранение PNG.
- **PWA** (`manifest.webmanifest`, `sw.js`, оффлайн-кэш) и адаптер для веб-порталов (`src/game/portal.js`).
- **Поддержка игровых рулей и вибрации** (Gamepad Haptics API).
