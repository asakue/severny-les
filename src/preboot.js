// Pre-bundle locale, handheld detection, and early error messages
// Set up touch handling before parsing the game bundle and compiling shaders.
(()=>{
 const root=document.documentElement;
 if(!matchMedia('(pointer:coarse)').matches&&!(navigator.maxTouchPoints>0&&matchMedia('(hover:none)').matches))return;
 root.classList.add('handheld');
 const standalone=()=>root.classList.toggle('standalone',navigator.standalone===true||matchMedia('(display-mode:standalone)').matches);
 standalone();window.addEventListener('pageshow',standalone);
 const gameplay=e=>!e.target.closest?.('#intro,#languageBackdrop,#pause,#seatPanel,#mirrorPanel,#audioPanel,#lensPanel,dialog');
 // If the browser restores an already magnified tab, allow pinching it back.
 const stopZoom=e=>{if(e.cancelable&&gameplay(e)&&!(window.visualViewport?.scale>1.01))e.preventDefault()};
 for(const event of ['gesturestart','gesturechange'])document.addEventListener(event,stopZoom,{passive:false,capture:true});
 document.addEventListener('touchmove',e=>{
   if(e.touches.length>1||e.scale!=null&&e.scale!==1)stopZoom(e);
 },{passive:false,capture:true});
 // Keep pointer events for the pedals. Suppress only their synthesized clicks.
 document.addEventListener('touchend',e=>{
   if(e.target.closest?.('#touch,#stage')&&e.cancelable)e.preventDefault();
 },{passive:false});
})();
// Runs before the 3D bundle, including for the loading and error messages.
// Only a manual override is persisted. "Auto" is evaluated on every load.
export const northLocale=(()=>{
 // Each entry follows the column order en, de, fr, es, pt-BR, ar, ja, zh-Hans.
// A vertical bar marks a preferred line break in a two-line hint.
const menuText={
  "Отмечайте {0}": ["Tag me {0}", "Markiere mich mit {0}", "Identifiez-moi avec {0}", "Etiquétame con {0}", "Me marque com {0}", "أشر إليّ في قصتك {0}", "{0} をタグ付けしてね", "记得标记我 {0}"],
  "Если вдруг захочется сделать музыку погромче,|снимите этот момент. Отметьте меня в сторис — я им поделюсь.": ["If you feel like turning up the music,|capture that moment. Tag me in your Stories and I’ll share it.", "Wenn du die Musik lauter drehen willst,|halt den Moment fest. Markiere mich in deiner Story, dann teile ich sie.", "Si vous avez envie de monter le son,|filmez cet instant. Identifiez-moi en story et je la partagerai.", "Si te dan ganas de subir la música,|graba ese momento. Etiquétame en tus historias y lo compartiré.", "Se der vontade de aumentar o som,|grave esse momento. Me marque nos Stories que eu compartilho.", "إذا شعرت فجأةً برغبة في رفع صوت الموسيقى،|صوّر تلك اللحظة وأشر إليّ في قصتك لأعيد نشرها.", "ふと音楽のボリュームを上げたくなったら、|その瞬間を撮ってストーリーズでタグ付けしてね。私もシェアします。", "如果有一刻，你忽然想把音乐调大，|就拍下那一刻吧。在快拍里标记我，我会转发。"],
  "Хочу собрать эту ночь из ваших коротких видео.|Отметьте меня в сторис — я поделюсь ими у себя.": ["I’d love to piece this night together from your clips.|Tag me in your Stories and I’ll share them on mine.", "Ich möchte diese Nacht aus euren kurzen Videos zusammensetzen.|Markiert mich in euren Storys, dann teile ich sie bei mir.", "J’aimerais raconter cette nuit à travers vos courtes vidéos.|Identifiez-moi dans vos stories et je les partagerai.", "Quiero contar esta noche con sus videos cortos.|Etiquétenme en sus historias y los compartiré en las mías.", "Quero montar essa noite com os vídeos curtos de vocês.|Me marquem nos Stories que eu compartilho nos meus.", "أودّ أن أجمع مقاطعكم القصيرة لأروي حكاية هذه الليلة.|أشيروا إليّ في قصصكم وسأشاركها في قصتي.", "みんなの短い動画をつないで、この夜を形にしたい。|ストーリーズでタグ付けしてくれたら、私もシェアします。", "我想用你们拍下的短片，拼出这一整夜。|在快拍里标记我吧，我会把它们分享到我的快拍里。"],
  "Ралли и спринт": ["Rally and sprint","Rallye und Sprint","Rallye et sprint","Rally y sprint","Rali e sprint","رالي وسبرنت","ラリーとスプリント","拉力赛与短程赛"],
  "Язык": ["Language","Sprache","Langue","Idioma","Idioma","اللغة","言語","语言"],
  "Как в браузере": ["Browser language","Browsersprache","Langue du navigateur","Idioma del navegador","Idioma do navegador","لغة المتصفح","ブラウザに合わせる","跟随浏览器"],
  "Режим заезда": ["Race mode","Rennmodus","Mode de course","Modo de carrera","Modo de corrida","نمط السباق","レースモード","比赛模式"],
  "Бесконечное ралли": ["Endless rally","Endlos-Rallye","Rallye sans fin","Rally sin fin","Rali sem fim","رالي بلا نهاية","エンドレスラリー","无尽拉力赛"],
  "Спринт": ["Sprint","Sprint","Sprint","Sprint","Sprint","سبرنت","スプリント","短程赛"],
  "Зимняя трасса, вид из салона BMW": ["Winter road seen from inside a BMW","Winterstrecke aus dem BMW-Cockpit","Route enneigée vue depuis l’habitacle d’une BMW","Carretera nevada desde el interior de un BMW","Estrada coberta de neve vista de dentro de um BMW","طريق شتوي من داخل سيارة بي إم دبليو","BMWの運転席から見た雪道","从宝马驾驶座望向冬日赛道"],
  "Подготовка трассы…": ["Preparing the course…","Strecke wird vorbereitet…","Préparation du parcours…","Preparando el recorrido…","Preparando a pista…","جارٍ تجهيز المسار…","コースを準備中…","正在准备赛道…"],
  "Не удалось запустить 3D. Открой файл в Chrome с аппаратным ускорением WebGL 2.": ["Couldn’t start the 3D view. Open the file in Chrome with hardware acceleration enabled for WebGL 2.","Die 3D-Ansicht konnte nicht gestartet werden. Öffne die Datei in Chrome mit aktivierter Hardwarebeschleunigung für WebGL 2.","Impossible de lancer la 3D. Ouvrez le fichier dans Chrome avec l’accélération matérielle activée pour WebGL 2.","No se pudo iniciar la vista 3D. Abre el archivo en Chrome con la aceleración de hardware activada para WebGL 2.","Não foi possível iniciar a visualização 3D. Abra o arquivo no Chrome com a aceleração de hardware ativada para WebGL 2.","تعذّر تشغيل العرض ثلاثي الأبعاد. افتح الملف في Chrome بعد تفعيل تسريع الأجهزة لدعم WebGL 2.","3D表示を開始できませんでした。Chrome で WebGL 2 のハードウェア アクセラレーションを有効にしてファイルを開いてください。","无法启动 3D 画面。请在 Chrome 中启用 WebGL 2 硬件加速后打开文件。"],
  "На весь экран": ["Full screen","Vollbild","Plein écran","Pantalla completa","Tela cheia","ملء الشاشة","全画面","全屏"],
  "В окно": ["Exit full screen","Fenstermodus","Mode fenêtré","Modo ventana","Modo janela","وضع النافذة","全画面を終了","退出全屏"],
  "В окне": ["Windowed","Fenstermodus","Mode fenêtré","Modo ventana","Modo janela","وضع النافذة","ウィンドウ表示","窗口模式"],
  "Выйти из полного экрана": ["Exit full screen","Vollbild beenden","Quitter le plein écran","Salir de pantalla completa","Sair da tela cheia","الخروج من وضع ملء الشاشة","全画面表示を終了","退出全屏模式"],
  "Настройки": ["Settings","Einstellungen","Paramètres","Ajustes","Configurações","الإعدادات","設定","设置"],
  "Пауза": ["Pause","Pause","Pause","Pausa","Pausa","إيقاف مؤقت","ポーズ","暂停"],
  "Продолжить": ["Resume","Fortsetzen","Reprendre","Continuar","Continuar","متابعة","再開","继续"],
  "Назад": ["Back","Zurück","Retour","Volver","Voltar","رجوع","戻る","返回"],
  "Закрыть": ["Close","Schließen","Fermer","Cerrar","Fechar","إغلاق","閉じる","关闭"],
  "Настройки заезда": ["Race settings","Renneinstellungen","Paramètres de course","Ajustes de carrera","Configurações da corrida","إعدادات السباق","レース設定","比赛设置"],
  "Масштаб рендера": ["Render scale","Renderskalierung","Échelle de rendu","Escala de renderizado","Escala de renderização","مقياس التصيير","レンダースケール","渲染比例"],
  "Лимит FPS": ["FPS limit","FPS-Limit","Limite de FPS","Límite de FPS","Limite de FPS","حدّ معدل الإطارات","FPS上限","帧率上限"],
  "Без лимита": ["Unlimited","Unbegrenzt","Illimité","Sin límite","Sem limite","بلا حد","無制限","不限"],
  "Сглаживание салона": ["Cockpit anti-aliasing","Kantenglättung im Cockpit","Anticrénelage de l’habitacle","Suavizado del habitáculo","Suavização na cabine","تنعيم حواف المقصورة","車内のアンチエイリアス","车内抗锯齿"],
  "Выкл.": ["Off","Aus","Non","No","Não","معطّل","オフ","关"],
  "Вкл.": ["On","Ein","Oui","Sí","Sim","مفعّل","オン","开"],
  "Недоступно на этой видеокарте": ["Not supported by this graphics card","Diese Grafikkarte unterstützt die Option nicht","Option non prise en charge par cette carte graphique","Esta tarjeta gráfica no admite esta opción","Esta placa de vídeo não oferece suporte a esta opção","بطاقة الرسومات لا تدعم هذا الخيار","このグラフィックカードでは利用できません","当前显卡不支持此选项"],
  "Управление": ["Controls","Steuerung","Commandes","Controles","Controles","التحكم","操作方法","操作"],
  "Звук": ["Audio","Ton","Son","Sonido","Áudio","الصوت","サウンド","音效"],
  "Посадка и объектив": ["Seat and lens","Sitz und Objektiv","Siège et objectif","Asiento y objetivo","Banco e lente","المقعد والعدسة","シートとレンズ","座椅与镜头"],
  "Интерфейс": ["HUD","Anzeige","Interface","Interfaz","Interface","واجهة اللعب","HUD","行车信息"],
  "Меню": ["Menu","Menü","Menu","Menú","Menu","القائمة","メニュー","菜单"],
  "Вернуться к выбору заезда": ["Back to race selection","Zurück zur Rennauswahl","Retour au choix de la course","Volver a la selección de carrera","Voltar à seleção de corrida","العودة إلى اختيار السباق","レース選択に戻る","返回比赛选择"],
  "Газ и тормоз": ["Throttle and brake","Gas und Bremse","Accélérer et freiner","Acelerar y frenar","Acelerar e frear","التسارع والفرملة","アクセルとブレーキ","油门与刹车"],
  "Руль": ["Steer","Lenken","Direction","Girar","Virar","التوجيه","ステアリング","转向"],
  "Ручник": ["Handbrake","Handbremse","Frein à main","Freno de mano","Freio de mão","فرامل اليد","サイドブレーキ","手刹"],
  "Пробел": ["Space","Leertaste","Espace","Espacio","Espaço","مفتاح المسافة","スペース","空格键"],
  "Обзор": ["Look around","Umsehen","Regarder autour de soi","Mirar alrededor","Olhar ao redor","النظر حولك","視点移動","环顾四周"],
  "Потянуть мышью": ["Drag with the mouse","Mit der Maus ziehen","Glisser avec la souris","Arrastrar con el ratón","Arrastar com o mouse","السحب بالماوس","マウスでドラッグ","拖动鼠标"],
  "Дворники": ["Wipers","Scheibenwischer","Essuie-glaces","Limpiaparabrisas","Limpador de para-brisa","مسّاحات الزجاج","ワイパー","雨刷"],
  "Запись заезда": ["Record run","Fahrt aufnehmen","Enregistrer la course","Grabación de la carrera","Gravação da corrida","تسجيل السباق","走行録画","比赛录像"],
  "На старт": ["Restart","Neustart","Recommencer","Volver a la salida","Voltar à largada","العودة إلى البداية","スタートに戻る","回到起点"],
  "Геймпад": ["Controller","Gamepad","Manette","Mando","Controle","يد التحكم","コントローラー","手柄"],
  "Стик": ["Left stick","Linker Stick","Stick gauche","Palanca izquierda","Analógico esquerdo","العصا اليسرى","左スティック","左摇杆"],
  "Убрать интерфейс": ["Hide HUD","Anzeige ausblenden","Masquer l’interface","Ocultar interfaz","Ocultar interface","إخفاء واجهة اللعب","HUDを非表示","隐藏行车信息"],
  "Включить звук": ["Unmute","Ton einschalten","Activer le son","Activar sonido","Ativar som","تشغيل الصوت","消音を解除","开启声音"],
  "Выключить звук": ["Mute","Ton ausschalten","Couper le son","Silenciar","Silenciar","كتم الصوت","消音","静音"],
  "Звук недоступен в этом браузере": ["Audio is unavailable in this browser","Ton ist in diesem Browser nicht verfügbar","Le son est indisponible dans ce navigateur","El sonido no está disponible en este navegador","O áudio não está disponível neste navegador","الصوت غير متاح في هذا المتصفح","このブラウザでは音声を再生できません","此浏览器无法播放声音"],
  "Общая громкость": ["Master volume","Gesamtlautstärke","Volume général","Volumen general","Volume geral","مستوى الصوت العام","全体音量","主音量"],
  "Колёса и снег": ["Tyres and snow","Reifen und Schnee","Pneus et neige","Neumáticos y nieve","Pneus e neve","الإطارات والثلج","タイヤと雪","轮胎与积雪"],
  "Мотор": ["Engine","Motor","Moteur","Motor","Motor","المحرّك","エンジン","发动机"],
  "Выхлоп": ["Exhaust","Auspuff","Échappement","Escape","Escapamento","العادم","排気音","排气声"],
  "Двойной щелчок для сброса": ["Double-click to reset","Doppelklick zum Zurücksetzen","Double-cliquez pour réinitialiser","Doble clic para restablecer","Clique duas vezes para redefinir","انقر مرتين لإعادة الضبط","ダブルクリックでリセット","双击重置"],
  "Вернуться в меню паузы": ["Back to pause menu","Zurück zum Pausenmenü","Retour au menu de pause","Volver al menú de pausa","Voltar ao menu de pausa","العودة إلى قائمة الإيقاف المؤقت","ポーズメニューに戻る","返回暂停菜单"],
  "Режим настройки объектива": ["Lens settings","Objektiveinstellungen","Réglages de l’objectif","Ajustes del objetivo","Ajustes da lente","إعدادات العدسة","レンズ設定","镜头设置"],
  "Посадка": ["Seat","Sitz","Siège","Asiento","Banco","المقعد","シート","座椅"],
  "На скорости": ["At speed","Während der Fahrt","À grande vitesse","En marcha","Em movimento","عند السرعة العالية","高速走行時","高速行驶"],
  "Фокусное расстояние": ["Focal length","Brennweite","Focale","Distancia focal","Distância focal","البعد البؤري","焦点距離","焦距"],
  "Эквивалент для кадра шириной 36 мм": ["Equivalent for a 36 mm wide frame","Umgerechnet auf 36 mm Bildbreite","Équivalent pour une image de 36 mm de large","Equivalente para un fotograma de 36 mm de ancho","Equivalente para um quadro de 36 mm de largura","ما يعادله في إطار بعرض 36 مم","画面幅36 mm換算","按 36 毫米画幅宽度换算"],
  "Влево / вправо": ["Left / right","Links / rechts","Gauche / droite","Izquierda / derecha","Esquerda / direita","يسار / يمين","左 / 右","左 / 右"],
  "Ниже / выше": ["Lower / higher","Tiefer / höher","Plus bas / plus haut","Más bajo / más alto","Mais baixo / mais alto","لأسفل / لأعلى","下 / 上","低 / 高"],
  "Назад / вперёд": ["Back / forward","Zurück / vor","Reculer / avancer","Atrás / adelante","Para trás / para a frente","للخلف / للأمام","後ろ / 前","后 / 前"],
  "Наклон взгляда": ["View tilt","Blickneigung","Inclinaison du regard","Inclinación de la vista","Inclinação da visão","ميل النظر","視線の傾き","视线俯仰角"],
  "Наклон взгляда, положительные значения вверх": ["View tilt, positive values tilt up","Blickneigung, positive Werte richten den Blick nach oben","Inclinaison du regard, les valeurs positives relèvent la vue","Inclinación de la vista, los valores positivos apuntan hacia arriba","Inclinação da visão, valores positivos elevam o olhar","ميل النظر، القيم الموجبة ترفع زاوية النظر","視線の傾き。正の値で上を向きます","视线俯仰角，正值表示向上看"],
  "Расширение кадра": ["Widen field of view","Sichtfeld erweitern","Élargir le champ de vision","Ampliar campo de visión","Ampliar campo de visão","توسيع مجال الرؤية","視野を広げる","扩大视野"],
  "Начало": ["Starts at","Beginn bei","Début à","Inicio","Início","سرعة البدء","開始速度","起始速度"],
  "Полное расширение": ["Full width at","Maximales Sichtfeld ab","Champ maximal à","Amplitud máxima","Campo máximo","سرعة الاتساع الكامل","最大視野に達する速度","视野最宽时的速度"],
  "Конечное фокусное": ["Final focal length","Endbrennweite","Focale finale","Distancia focal final","Distância focal final","البعد البؤري النهائي","最終焦点距離","最终焦距"],
  "Предпросмотр": ["Preview","Vorschau","Aperçu","Vista previa","Prévia","معاينة","プレビュー","预览"],
  "В кадре сейчас": ["Current focal length","Aktuelle Brennweite","Focale actuelle","Distancia focal actual","Distância focal atual","البعد البؤري الحالي","現在の焦点距離","当前焦距"],
  "Сбросить": ["Reset","Zurücksetzen","Réinitialiser","Restablecer","Redefinir","إعادة الضبط","リセット","重置"],
  "Готово": ["Done","Fertig","Terminé","Listo","Concluir","تم","完了","完成"],
  "Сбросить расширение на скорости": ["Reset speed-based view widening","Tempoabhängige Sichtfelderweiterung zurücksetzen","Réinitialiser l’élargissement du champ de vision en fonction de la vitesse","Restablecer la ampliación del campo de visión según la velocidad","Redefinir a ampliação do campo de visão com a velocidade","إعادة ضبط اتساع مجال الرؤية مع السرعة","速度に応じた視野の変化をリセット","重置随车速扩大的视野"],
  "Сбросить посадку и базовый объектив": ["Reset seat and base focal length","Sitz und Grundbrennweite zurücksetzen","Réinitialiser le siège et la focale de base","Restablecer el asiento y la distancia focal inicial","Redefinir o banco e a distância focal inicial","إعادة ضبط المقعد والبعد البؤري الأساسي","シート位置と基本焦点距離をリセット","重置座椅位置与初始焦距"],
  "14 мм — самый широкий угол. Увеличь базовое фокусное во вкладке «Посадка».": ["14 mm is the widest angle. Increase the base focal length in the Seat tab.","14 mm ist der weiteste Bildwinkel. Erhöhe die Brennweite unter „Sitz“.","À 14 mm, le champ est déjà maximal. Augmentez la focale dans l’onglet « Siège ».","14 mm es el ángulo más amplio. Aumenta la distancia focal en la pestaña «Asiento».","Com 14 mm, o ângulo já é o mais amplo. Aumente a distância focal na aba “Banco”.","عند 14 مم تكون الرؤية في أوسع نطاق. زِد البعد البؤري في تبويب «المقعد».","14 mmで最も広い画角になります。「シート」タブで焦点距離を長くしてください。","14 毫米已是最广视角。请在“座椅”选项卡中增大初始焦距。"],
  "От {0} до {1}. Меньше миллиметров — шире кадр.": ["{0} to {1}. A shorter focal length gives a wider view.","Von {0} bis {1}. Je kürzer die Brennweite, desto weiter der Blick.","De {0} à {1}. Plus la focale est courte, plus le champ est large.","De {0} a {1}. A menor distancia focal, mayor campo de visión.","De {0} a {1}. Quanto menor a distância focal, mais amplo o campo de visão.","من {0} إلى {1}. كلما قصر البعد البؤري اتسع مجال الرؤية.","{0}から{1}まで。焦点距離が短いほど視野が広がります。","从{0}到{1}。焦距越短，视野越宽。"],
  "Для полного погружения включите музыку,|под которую хочется ехать всю ночь.": ["For the full experience, put on a song|that makes you want to drive all night.","Leg die Musik auf, zu der du am liebsten|die ganze Nacht fahren würdest.","Choisissez une musique qui vous donne envie|de rouler jusqu’au bout de la nuit.","Para entrar en ambiente, pon música|que te dé ganas de conducir toda la noche.","Para entrar no clima, coloque uma música|que dê vontade de dirigir a noite toda.","لتنسجم مع الطريق، شغّل موسيقى|تجعلك ترغب في القيادة طوال الليل.","朝まで走り続けたくなる曲をかけて、|夜のドライブに浸ってみてください。","放一首让你想开车到天亮的歌，|尽情享受这段夜路。"],
  "Если игра тормозит, уменьшите в настройках|масштаб рендера и уровень сглаживания.": ["If the game stutters, lower the render scale|and anti-aliasing level in Settings.","Wenn das Spiel ruckelt, reduziere in den Einstellungen|die Renderskalierung und die Kantenglättung.","En cas de saccades, réduisez l’échelle de rendu|et l’anticrénelage dans les paramètres.","Si el juego va a tirones, reduce la escala de renderizado|y el suavizado en los ajustes.","Se o jogo travar, reduza a escala de renderização|e a suavização nas configurações.","إذا تقطّعت الصورة، خفّض مقياس التصيير|ومستوى تنعيم الحواف من الإعدادات.","動きがカクつく場合は、設定でレンダースケールと|アンチエイリアスのレベルを下げてください。","如果游戏卡顿，请在设置中调低|渲染比例和抗锯齿等级。"]
};

// Source labels are Russian. Translation order: en, de, fr, es, pt-BR, ar, ja, zh-Hans.
// Distances include their units. The caller supplies formatted time and numeric values.
const raceText={
 'м':['m','m','m','m','m','م','m','米'],
 'км':['km','km','km','km','km','كم','km','公里'],
 'км/ч':['km/h','km/h','km/h','km/h','km/h','كم/س','km/h','公里/时'],
 'мм':['mm','mm','mm','mm','mm','مم','mm','毫米'],
 'см':['cm','cm','cm','cm','cm','سم','cm','厘米'],
 'До следующего километра':['To the next kilometre','Bis zum nächsten Kilometer','Jusqu’au prochain kilomètre','Hasta el próximo kilómetro','Até o próximo quilômetro','حتى الكيلومتر التالي','次のキロ地点まで','距下一个整公里点'],
 'FPS · старт {0}   /   последняя секунда {1}':['FPS · Start {0}   /   Last second {1}','FPS · Start {0}   /   Letzte Sekunde {1}','FPS · Départ {0}   /   Dernière seconde {1}','FPS · Inicio {0}   /   Último segundo {1}','FPS · Largada {0}   /   Último segundo {1}','إطار/ث · البداية {0}   /   آخر ثانية {1}','FPS · スタート時 {0}   /   直近1秒 {1}','帧率 · 起步 {0}   /   最近一秒 {1}'],
 'Минимум за секунду · {0} FPS на {1} · {2} · кадров дольше 50 мс — {3}':[
   'Lowest 1 s average · {0} FPS at {1} · {2} · Frames over 50 ms — {3}',
   'Niedrigster 1-s-Schnitt · {0} FPS bei {1} · {2} · Frames über 50 ms — {3}',
   'Moyenne min. sur 1 s · {0} FPS à {1} · {2} · Images de plus de 50 ms — {3}',
   'Media mínima en 1 s · {0} FPS en {1} · {2} · Fotogramas de más de 50 ms — {3}',
   'Média mínima em 1 s · {0} FPS em {1} · {2} · Quadros acima de 50 ms — {3}',
   'أدنى متوسط لثانية واحدة · {0} إطار/ث عند {1} · {2} · إطارات تجاوزت 50 مللي ثانية — {3}',
   '1秒平均の最低値 · {0} FPS（{1}地点） · {2} · 50ミリ秒超のフレーム数 {3}',
   '最低秒均帧率 · {0} FPS（{1}处） · {2} · 超过50毫秒的帧数 {3}'
 ],
 'На дистанцию':['Distance challenge','Distanzfahrt','Défi distance','Reto de distancia','Desafio de distância','تحدي المسافة','距離チャレンジ','距离挑战'],
 'На время':['Time trial','Zeitfahren','Contre-la-montre','Contrarreloj','Contra o relógio','سباق ضد الساعة','タイムアタック','计时赛'],
 'Лучшее {0}':['Best {0}','Bestzeit {0}','Meilleur temps {0}','Mejor tiempo {0}','Melhor tempo {0}','أفضل وقت {0}','ベスト {0}','最佳用时 {0}'],
 'Тренировка':['Practice','Training','Entraînement','Práctica','Treino','تدريب','練習','练习'],
 'Тренировка · без рекорда':['Practice · No records saved','Training · Ohne Wertung','Entraînement · Sans record','Práctica · Sin récord','Treino · Sem recorde','تدريب · بلا أرقام قياسية','練習 · 記録対象外','练习 · 不计入纪录'],
 'Новый рекорд':['New record','Neuer Rekord','Nouveau record','Nuevo récord','Novo recorde','رقم قياسي جديد','新記録','新纪录'],
 'Рекорд {0}':['Best {0}','Rekord {0}','Record {0}','Récord {0}','Recorde {0}','الرقم القياسي {0}','ベスト {0}','最佳纪录 {0}'],
 'Пройдено {0}':['Distance {0}','Gefahren {0}','Distance parcourue {0}','Distancia recorrida {0}','Distância percorrida {0}','المسافة المقطوعة {0}','走行距離 {0}','已行驶 {0}'],
 'Пройдено {0} из {1}':['Distance {0} of {1}','Gefahren {0} von {1}','Distance parcourue {0} sur {1}','Distancia recorrida {0} de {1}','Distância percorrida {0} de {1}','المسافة المقطوعة {0} من {1}','走行距離 {0} / {1}','已行驶 {0} / {1}'],
 'Тренировка завершена':['Practice complete','Training beendet','Entraînement terminé','Práctica completada','Treino concluído','انتهى التدريب','練習終了','练习结束'],
 'Лучшее время':['Best time','Bestzeit','Meilleur temps','Mejor tiempo','Melhor tempo','أفضل وقت','ベストタイム','最佳用时'],
 'Финиш':['Finish','Ziel','Arrivée','Meta','Chegada','النهاية','ゴール','终点'],
 'Отрезок {0}':['Section {0}','Abschnitt {0}','Tronçon {0}','Tramo {0}','Trecho {0}','طول المقطع {0}','区間 {0}','路段 {0}'],
 'Занос {0}':['Drift {0}','Drift {0}','Drift de {0}','Derrape de {0}','Drift de {0}','انجراف لمسافة {0}','ドリフト {0}','漂移 {0}'],
 'Без длинного заноса':['No long drifts','Keine langen Drifts','Aucun drift prolongé','Sin derrapes largos','Sem drifts longos','لا انجرافات طويلة','ロングドリフトなし','无长距离漂移'],
 'Угол до {0}°':['Max angle {0}°','Max. Winkel {0}°','Angle max. {0}°','Ángulo máx. {0}°','Ângulo máx. {0}°','أقصى زاوية {0}°','最大角度 {0}°','最大角度 {0}°'],
 'Ещё заезд':['Race again','Noch mal','Rejouer','Otra carrera','Correr de novo','سباق آخر','もう一度','再跑一次'],
 'Удар в дерево':['Hit a tree','Baum getroffen','Choc contre un arbre','Choque contra un árbol','Batida em árvore','اصطدام بشجرة','木に衝突','撞树'],
 'Полный экран недоступен в этом окне':['Full screen is unavailable in this window','Vollbild ist in diesem Fenster nicht verfügbar','Le plein écran est indisponible dans cette fenêtre','La pantalla completa no está disponible en esta ventana','A tela cheia não está disponível nesta janela','وضع ملء الشاشة غير متاح في هذه النافذة','このウィンドウでは全画面表示を利用できません','此窗口不支持全屏'],
 'Тренировка · Разгон с хода · W для газа':['Practice · Rolling start · W to accelerate','Training · Fliegender Start · W zum Beschleunigen','Entraînement · Départ lancé · W pour accélérer','Práctica · Salida lanzada · W para acelerar','Treino · Largada em movimento · W para acelerar','تدريب · انطلاق أثناء الحركة · W للتسارع','練習 · ローリングスタート · Wで加速','练习 · 行进间起步 · 按 W 加速'],
 'Розовые фонари':['Pink streetlights','Rosa Laternen','Lampadaires roses','Farolas rosas','Postes de luz rosa','مصابيح وردية','ピンクの街灯','粉色路灯'],
 'Два фонаря':['Two streetlights','Zwei Laternen','Deux lampadaires','Dos farolas','Dois postes de luz','مصباحان','二つの街灯','两盏路灯'],
 'Затяжной подъём':['Long climb','Langer Anstieg','Longue montée','Subida larga','Subida longa','صعود طويل','長い上り坂','长上坡'],
 'Просвет в лесу':['Forest clearing','Waldlichtung','Clairière','Claro del bosque','Clareira na mata','فسحة في الغابة','森の空き地','林间空地'],
 'Узкая прямая':['Narrow straight','Schmale Gerade','Ligne droite étroite','Recta estrecha','Reta estreita','طريق مستقيم ضيق','狭い直線','狭窄直道'],
 'Широкая прямая':['Wide straight','Breite Gerade','Ligne droite large','Recta ancha','Reta larga','طريق مستقيم واسع','広い直線','宽阔直道'],
 'Тренировка · {0} · N для смены':['Practice · {0} · N for next section','Training · {0} · N für nächsten Abschnitt','Entraînement · {0} · N pour changer','Práctica · {0} · N para cambiar','Treino · {0} · N para mudar','تدريب · {0} · N للمقطع التالي','練習 · {0} · Nで次の区間へ','练习 · {0} · 按 N 切换路段'],
 'Вправо':['Right','Rechts','Droite','Derecha','Direita','يمين','右','右转'],
 'Влево':['Left','Links','Gauche','Izquierda','Esquerda','يسار','左','左转'],
 'Задний ход':['Reverse','Rückwärts','Marche arrière','Marcha atrás','Marcha à ré','رجوع','バック','倒车'],
 'W · вперёд':['W · Forward','W · Vorwärts','W · Avancer','W · Avanzar','W · Avançar','W · للأمام','W · 前進','W · 前进'],
 'S · задний ход':['S · Reverse','S · Rückwärts','S · Reculer','S · Retroceder','S · Ré','S · للخلف','S · バック','S · 倒车'],
 'Занос':['Drift','Drift','Drift','Derrape','Drift','انجراف','ドリフト','漂移'],
 'W · газ':['W · Accelerate','W · Gas','W · Accélérer','W · Acelerar','W · Acelerar','W · تسارع','W · 加速','W · 加速'],
 'Без помощи':['Assists off','Ohne Hilfen','Sans assistance','Sin ayudas','Sem assistência','بلا مساعدة','アシストなし','辅助关闭'],
 'Сначала заверши запись клавишей V':['Stop recording with V first','Beende zuerst die Aufnahme mit V','Appuie d’abord sur V pour arrêter l’enregistrement','Pulsa V para detener la grabación primero','Primeiro, pressione V para encerrar a gravação','اضغط على V أولًا لإنهاء التسجيل','先にVで録画を終了してください','请先按 V 结束录制'],
 'Записать заезд':['Record run','Fahrt aufnehmen','Enregistrer la course','Grabar carrera','Gravar corrida','تسجيل السباق','走行を録画','录制比赛'],
 'Отменить запись':['Cancel recording','Aufnahme abbrechen','Annuler l’enregistrement','Cancelar grabación','Cancelar gravação','إلغاء التسجيل','録画をキャンセル','取消录制'],
 'Завершить запись':['Stop recording','Aufnahme beenden','Arrêter l’enregistrement','Detener grabación','Encerrar gravação','إنهاء التسجيل','録画を終了','结束录制'],
 'Жду старта':['Waiting for start','Warte auf Start','En attente du départ','Esperando la salida','Aguardando a largada','بانتظار الانطلاق','スタート待ち','等待起步'],
 'Стоп':['Stop','Stopp','Arrêter','Detener','Parar','إيقاف','停止','停止'],
 'Экспорт заезда':['Export run','Fahrt exportieren','Exporter la course','Exportar carrera','Exportar corrida','تصدير السباق','走行動画を書き出す','导出比赛录像'],
 'Скачать MP4':['Download MP4','MP4 herunterladen','Télécharger le MP4','Descargar MP4','Baixar MP4','تنزيل MP4','MP4をダウンロード','下载 MP4'],
 'Повторить экспорт':['Retry export','Erneut exportieren','Relancer l’export','Volver a exportar','Exportar de novo','إعادة التصدير','再度書き出す','重新导出'],
 'Последний MP4':['Latest MP4','Letzte MP4-Datei','Dernier MP4','Último MP4','Último MP4','آخر ملف MP4','直近のMP4','最近的 MP4'],
 'Экспорт недоступен':['Export unavailable','Export nicht verfügbar','Export indisponible','Exportación no disponible','Exportação indisponível','التصدير غير متاح','書き出し不可','无法导出'],
 'Открой этот файл в Chrome на компьютере с поддержкой кодирования H.264 и AAC.':[
   'Open this file in Chrome on a computer that supports H.264 and AAC encoding.',
   'Öffne diese Datei in Chrome auf einem Computer, der H.264 und AAC kodieren kann.',
   'Ouvre ce fichier dans Chrome sur un ordinateur qui prend en charge l’encodage H.264 et AAC.',
   'Abre este archivo en Chrome en un equipo compatible con la codificación H.264 y AAC.',
   'Abra este arquivo no Chrome em um computador com suporte à codificação H.264 e AAC.',
   'افتح هذا الملف في Chrome على كمبيوتر يدعم الترميز بصيغتي H.264 وAAC.',
   'H.264とAACのエンコードに対応したパソコンで、このファイルをChromeで開いてください。',
   '请在支持 H.264 和 AAC 编码的电脑上用 Chrome 打开此文件。'
 ],
 'Запись начнётся со стартом · V для отмены':['Recording starts when you set off · V to cancel','Aufnahme ab dem Start · V zum Abbrechen','Enregistrement dès le départ · V pour annuler','La grabación empezará al salir · V para cancelar','Gravação a partir da largada · V para cancelar','يبدأ التسجيل عند الانطلاق · V للإلغاء','発進と同時に録画開始 · Vでキャンセル','起步时开始录制 · 按 V 取消'],
 'Запись · V для завершения':['Recording · V to stop','Aufnahme läuft · V zum Beenden','Enregistrement · V pour arrêter','Grabando · V para detener','Gravando · V para encerrar','جارٍ التسجيل · V للإنهاء','録画中 · Vで終了','录制中 · 按 V 结束'],
 'Запись отменена':['Recording cancelled','Aufnahme abgebrochen','Enregistrement annulé','Grabación cancelada','Gravação cancelada','أُلغي التسجيل','録画をキャンセルしました','已取消录制'],
 'Отменяем…':['Cancelling…','Abbruch läuft…','Annulation…','Cancelando…','Cancelando…','جارٍ الإلغاء…','キャンセル中…','正在取消…'],
 'Заезд готов':['Video ready','Video fertig','Vidéo prête','Vídeo listo','Vídeo pronto','الفيديو جاهز','動画が完成しました','视频已生成'],
 'Подготовка видео':['Preparing video','Video wird vorbereitet','Préparation de la vidéo','Preparando el vídeo','Preparando o vídeo','جارٍ تحضير الفيديو','動画を準備中','正在准备视频'],
 'Заезд {0} · Без интерфейса и пауз':['Run {0} · No HUD or pauses','Fahrt {0} · Ohne HUD und Pausen','Course de {0} · Sans interface ni pauses','Carrera de {0} · Sin interfaz ni pausas','Corrida de {0} · Sem interface nem pausas','مدة السباق {0} · دون واجهة أو توقفات','走行時間 {0} · UIと一時停止を除く','行驶时长 {0} · 不含界面和暂停时段'],
 'Отменить':['Cancel','Abbrechen','Annuler','Cancelar','Cancelar','إلغاء','キャンセル','取消'],
 'Сборка MP4':['Finalising MP4','MP4 wird erstellt','Finalisation du MP4','Generando MP4','Gerando MP4','جارٍ إنشاء ملف MP4','MP4を作成中','正在生成 MP4'],
 'Экспорт · {0}%':['Exporting · {0}%','Export · {0}%','Export · {0} %','Exportando · {0} %','Exportando · {0}%','جارٍ التصدير · {0}%','書き出し中 · {0}%','正在导出 · {0}%'],
 '{0} из {1} · Оставь вкладку открытой':['{0} of {1} · Keep this tab open','{0} von {1} · Lass diesen Tab geöffnet','{0} sur {1} · Laisse cet onglet ouvert','{0} de {1} · Mantén esta pestaña abierta','{0} de {1} · Mantenha esta aba aberta','{0} من {1} · أبقِ علامة التبويب مفتوحة','{0} / {1} · このタブを閉じないでください','{0} / {1} · 请勿关闭此标签页'],
 '{0} · {1} МБ · Стерео · Без интерфейса':['{0} · {1} MB · Stereo · No HUD','{0} · {1} MB · Stereo · Ohne HUD','{0} · {1} Mo · Stéréo · Sans interface','{0} · {1} MB · Estéreo · Sin interfaz','{0} · {1} MB · Estéreo · Sem interface','{0} · {1} ميغابايت · ستيريو · دون واجهة','{0} · {1} MB · ステレオ · UIなし','{0} · {1} MB · 立体声 · 无界面'],
 'Экспорт остановлен':['Export stopped','Export gestoppt','Export interrompu','Exportación detenida','Exportação interrompida','توقّف التصدير','書き出しを中止しました','导出已停止'],
 'Не удалось собрать видео':['Couldn’t create video','Video konnte nicht erstellt werden','Impossible de créer la vidéo','No se pudo crear el vídeo','Não foi possível gerar o vídeo','تعذّر إنشاء الفيديو','動画を作成できませんでした','视频生成失败'],
 'Заезд сохранён до следующей записи или закрытия вкладки. Можно повторить экспорт.':[
   'You can retry the export until you start a new recording or close this tab.',
   'Du kannst den Export wiederholen, bis du eine neue Aufnahme startest oder diesen Tab schließt.',
   'Tu peux relancer l’export tant que tu ne démarres pas un autre enregistrement et que tu gardes cet onglet ouvert.',
   'Puedes volver a exportar la carrera hasta que inicies otra grabación o cierres esta pestaña.',
   'Você pode repetir a exportação até iniciar outra gravação ou fechar esta aba.',
   'يمكنك إعادة تصدير السباق ما لم تبدأ تسجيلًا جديدًا أو تغلق علامة التبويب هذه.',
   '次の録画を始めるか、このタブを閉じるまでは、もう一度書き出せます。',
   '在开始下次录制或关闭此标签页之前，你可以重新导出本次录像。'
 ],
 '30 кадров/с':['30 fps','30 fps','30 i/s','30 fps','30 fps','30 إطارًا/ث','30 fps','30 帧/秒'],
 'Стерео':['Stereo','Stereo','Stéréo','Estéreo','Estéreo','ستيريو','ステレオ','立体声']
};

const driverText={
 "Откуда ты?":["Where are you from?","Woher kommst du?","Tu viens d’où ?","¿De dónde eres?","De onde você é?","من أين أنت؟","どこから来たの？","你来自哪里？"],
 "Выбери страну. Её флаг появится рядом с именем в таблице рекордов.":["Choose a country. Its flag will appear beside your name on the leaderboard.","Wähle ein Land aus. In der Bestenliste erscheint seine Flagge neben deinem Namen.","Choisis un pays. Son drapeau figurera à côté de ton nom dans le classement.","Elige un país. Su bandera aparecerá junto a tu nombre en la clasificación.","Escolha um país. A bandeira aparecerá ao lado do seu nome no ranking.","اختر بلدًا ليظهر علمه بجانب اسمك في لوحة الترتيب.","国を選ぶと、ランキングの名前の横に国旗が表示されます。","选择国家后，排行榜会在你的名字旁显示国旗。"],
 "Выбери страну":["Choose a country","Land auswählen","Choisis un pays","Elige un país","Escolha um país","اختر بلدًا","国を選択","选择国家"],
 "Поиск страны":["Search countries","Land suchen","Rechercher un pays","Buscar país","Buscar país","ابحث عن بلد","国を検索","搜索国家"],
 "Пропустить":["Skip","Überspringen","Passer","Omitir","Pular","تخطّي","スキップ","跳过"],
 "Без флага":["No flag","Ohne Flagge","Sans drapeau","Sin bandera","Sem bandeira","بدون علم","国旗なし","不显示国旗"],
 "Сменить имя или страну":["Change name or country","Name oder Land ändern","Changer de nom ou de pays","Cambiar de nombre o país","Alterar nome ou país","تغيير الاسم أو البلد","名前や国を変更","更改名字或国家"],
 "Ничего не найдено":["No matches","Keine Treffer","Aucun résultat","Sin resultados","Nenhum resultado","لا توجد نتائج","見つかりませんでした","没有匹配的结果"],
 "Как тебя называть?":["What should we call you?","Wie sollen wir dich nennen?","Comment on t’appelle ?","¿Cómo te llamamos?","Como podemos te chamar?","بأي اسم نناديك؟","なんて呼べばいい？","怎么称呼你？"],
 "В таблице рекордов — твоё лучшее время в спринте и максимальная дистанция в бесконечном ралли.":["The leaderboard shows your fastest sprint and how far you’ve driven in a single endless rally.","In der Bestenliste stehen deine schnellste Sprintzeit und deine längste Strecke in der Endlos-Rallye.","Le classement affiche ton meilleur temps en sprint et ta plus longue distance en rallye sans fin.","La clasificación muestra tu mejor tiempo en el esprint y la mayor distancia recorrida en el rally infinito.","O ranking mostra seu melhor tempo no sprint e a maior distância percorrida no rali infinito.","تُظهر لوحة الترتيب أفضل وقت لك في سبرنت وأطول مسافة قطعتها في رالي بلا نهاية.","ランキングにはスプリントのベストタイムと、エンドレスラリーの最長走行距離が記録されます。","排行榜会记录你的短程赛最快用时和无尽拉力赛最远行驶距离。"],
 "Рекорды хранятся только в этом браузере.":["Records are saved in this browser only.","Rekorde werden nur in diesem Browser gespeichert.","Les records sont enregistrés uniquement dans ce navigateur.","Los récords solo se guardan en este navegador.","Os recordes ficam salvos apenas neste navegador.","تُحفظ الأرقام القياسية في هذا المتصفح فقط.","記録はこのブラウザにのみ保存されます。","成绩仅保存在此浏览器中。"],
 "Рекорды хранятся до закрытия страницы.":["Records last until you close this page.","Rekorde bleiben erhalten, bis du die Seite schließt.","Les records sont conservés jusqu’à la fermeture de cette page.","Los récords se guardan hasta que cierres la página.","Os recordes ficam disponíveis até você fechar a página.","تبقى الأرقام القياسية حتى تغلق الصفحة.","記録はこのページを閉じるまで残ります。","关闭页面后记录将消失。"],
 "Сменить имя":["Change name","Namen wechseln","Changer de nom","Cambiar de nombre","Trocar de nome","تغيير الاسم","名前を変更","更改名字"],
 "Гость":["Guest","Gast","Invité","Invitado","Visitante","ضيف","ゲスト","游客"],
 "Ехать без имени":["Drive as a guest","Als Gast fahren","Rouler en invité","Jugar sin nombre","Jogar sem nome","القيادة كضيف","ゲストで走る","以游客身份驾驶"],
 "Имя или ник":["Name or nickname","Name oder Spitzname","Nom ou pseudo","Nombre o apodo","Nome ou apelido","الاسم أو اللقب","名前またはニックネーム","名字或昵称"],
 "Дальше":["Continue","Weiter","Continuer","Continuar","Continuar","متابعة","次へ","继续"],
 "Таблица рекордов":["Leaderboard","Bestenliste","Classement","Clasificación","Ranking","لوحة الترتيب","ランキング","排行榜"],
 "Имя":["Name","Name","Nom","Nombre","Nome","الاسم","名前","名字"],
 "Время":["Time","Zeit","Temps","Tiempo","Tempo","الوقت","タイム","用时"],
 "Дистанция":["Distance","Strecke","Distance","Distancia","Distância","المسافة","走行距離","距离"],
 "Пока нет заездов в ралли.":["No rally records yet.","Noch keine Rallye-Rekorde.","Pas encore de record en rallye.","Aún no hay récords de rally.","Ainda não há recordes no rali.","لا توجد أرقام قياسية للرالي بعد.","ラリーの記録はまだありません。","暂无拉力赛成绩。"],
 "Пока никто не финишировал в спринте.":["No one has finished a sprint yet.","Noch hat niemand das Sprintziel erreicht.","Personne n’a encore terminé le sprint.","Nadie ha completado el esprint todavía.","Ninguém terminou o sprint ainda.","لم يُنهِ أحد سبرنت بعد.","まだ誰もスプリントを完走していません。","还没有人跑完短程赛。"]
};

// Each entry follows the column order en, de, fr, es, pt-BR, ar, ja, zh-Hans.
const padText={
  "Способ управления": ["Input method","Eingabemethode","Mode de contrôle","Método de control","Método de controle","طريقة التحكم","操作方法","操作方式"],
  "Клавиатура": ["Keyboard","Tastatur","Clavier","Teclado","Teclado","لوحة المفاتيح","キーボード","键盘"],
  "Геймпад": ["Controller","Gamepad","Manette","Mando","Controle","يد التحكم","コントローラー","手柄"],
  "Подключён": ["Connected","Verbunden","Connectée","Conectado","Conectado","متصلة","接続済み","已连接"],
  "Не подключён": ["Not connected","Nicht verbunden","Non connectée","Sin conectar","Desconectado","غير متصلة","未接続","未连接"],
  "Нажми любую кнопку на геймпаде": ["Press any button on the controller","Drücke eine beliebige Taste am Gamepad","Appuyez sur une touche de la manette","Pulsa cualquier botón del mando","Pressione qualquer botão do controle","اضغط على أي زر في يد التحكم","コントローラーのいずれかのボタンを押してください","请按手柄上的任意按键"],
  "Устройство": ["Device","Gerät","Périphérique","Dispositivo","Dispositivo","الجهاز","デバイス","设备"],
  "Чувствительность руля": ["Steering sensitivity","Lenkempfindlichkeit","Sensibilité de la direction","Sensibilidad de la dirección","Sensibilidade da direção","حساسية التوجيه","ステアリング感度","转向灵敏度"],
  "Мёртвая зона стика": ["Stick dead zone","Stick-Totzone","Zone morte du stick","Zona muerta de la palanca","Zona morta do analógico","المنطقة الميتة للعصا","スティックのデッドゾーン","摇杆死区"],
  "Мёртвая зона курков": ["Trigger dead zone","Trigger-Totzone","Zone morte des gâchettes","Zona muerta de los gatillos","Zona morta dos gatilhos","المنطقة الميتة للزنادين","トリガーのデッドゾーン","扳机死区"],
  "Назначение кнопок": ["Button mapping","Tastenbelegung","Attribution des touches","Asignación de botones","Mapeamento de botões","تعيين الأزرار","ボタン割り当て","按键设置"],
  "Ручник": ["Handbrake","Handbremse","Frein à main","Freno de mano","Freio de mão","فرامل اليد","サイドブレーキ","手刹"],
  "Дворники": ["Wipers","Scheibenwischer","Essuie-glaces","Limpiaparabrisas","Limpador de para-brisa","مسّاحات الزجاج","ワイパー","雨刷"],
  "Пауза": ["Pause","Pause","Pause","Pausa","Pausa","إيقاف مؤقت","ポーズ","暂停"],
  "Рестарт": ["Restart","Neustart","Recommencer","Reiniciar","Reiniciar","إعادة البدء","リスタート","重新开始"],
  "Руль": ["Steer","Lenken","Direction","Girar","Virar","التوجيه","ステアリング","转向"],
  "Газ": ["Throttle","Gas","Accélérer","Acelerar","Acelerar","التسارع","アクセル","油门"],
  "Тормоз": ["Brake","Bremse","Freiner","Frenar","Frear","الفرملة","ブレーキ","刹车"],
  "По умолчанию": ["Defaults","Standardwerte","Par défaut","Predeterminados","Padrão","الإعدادات الافتراضية","初期設定","默认设置"],
  "Не назначено": ["Unassigned","Nicht belegt","Non attribué","Sin asignar","Não atribuído","غير معيّن","未割り当て","未分配"],
  "Геймпад отключён": ["Controller disconnected","Gamepad getrennt","Manette déconnectée","Mando desconectado","Controle desconectado","انقطع اتصال يد التحكم","コントローラーの接続が切れました","手柄已断开连接"],
  "Отпусти курки": ["Release the triggers","Lass die Trigger los","Relâchez les gâchettes","Suelta los gatillos","Solte os gatilhos","أفلت الزنادين","トリガーを離してください","请松开扳机键"],
  "Левый стик": ["Left stick","Linker Stick","Stick gauche","Palanca izquierda","Analógico esquerdo","العصا اليسرى","左スティック","左摇杆"],
  "Кнопка {0}": ["Button {0}","Taste {0}","Touche {0}","Botón {0}","Botão {0}","زر {0}","ボタン{0}","按键 {0}"],
  "Выбери другую кнопку": ["Choose another button","Wähle eine andere Taste","Choisissez une autre touche","Elige otro botón","Escolha outro botão","اختر زرًا آخر","別のボタンを選んでください","请选择其他按键"],
  "Подключи геймпад или выбери клавиатуру": ["Connect a controller or select Keyboard","Schließe ein Gamepad an oder wähle Tastatur","Branchez une manette ou choisissez le clavier","Conecta un mando o selecciona el teclado","Conecte um controle ou selecione o teclado","وصّل يد تحكم أو اختر لوحة المفاتيح","コントローラーを接続するか、キーボードを選んでください","请连接手柄或选择键盘"],
  "Геймпад {0}": ["Controller {0}","Gamepad {0}","Manette {0}","Mando {0}","Controle {0}","يد التحكم {0}","コントローラー{0}","手柄 {0}"],
  "Проверка ввода": ["Input test","Eingabetest","Test des commandes","Prueba de controles","Teste dos controles","اختبار التحكم","入力テスト","输入测试"],
  "Назад": ["Back","Zurück","Retour","Volver","Voltar","رجوع","戻る","返回"],
  "Нажми кнопку…": ["Press a button…","Taste drücken…","Appuyez sur une touche…","Pulsa un botón…","Pressione um botão…","اضغط على زر…","ボタンを押してください…","请按下按键…"],
  "Автоматически": ["Auto","Automatisch","Automatique","Automático","Automático","تلقائي","自動","自动"],
  "Удерживай для заднего хода": ["Hold to reverse","Zum Rückwärtsfahren halten","Maintenez pour reculer","Mantén pulsado para dar marcha atrás","Segure para dar ré","اضغط مطولًا للرجوع للخلف","長押しでバック","按住倒车"]
};

const onlineText={
 "В мире":["Global","Weltweit","Monde","Mundial","Mundial","عالمي","世界","全球"],
 "На устройстве":["On device","Auf dem Gerät","Sur cet appareil","En este dispositivo","Neste dispositivo","على الجهاز","この端末","本机"],
 "Обновить":["Refresh","Aktualisieren","Actualiser","Actualizar","Atualizar","تحديث","更新","刷新"],
 "Ещё":["More","Mehr","Plus","Más","Mais","المزيد","もっと見る","更多"],
 "Загружаем рекорды…":["Loading records…","Lade Rekorde…","Chargement des records…","Cargando récords…","Carregando recordes…","جارٍ تحميل الأرقام القياسية…","記録を読み込み中…","正在加载成绩…"],
 "Нет связи с рейтингом. Личные рекорды доступны на устройстве.":["Can’t reach the leaderboard. Your personal bests are still on this device.","Bestenliste nicht erreichbar. Deine persönlichen Rekorde sind auf diesem Gerät verfügbar.","Classement indisponible. Tes records personnels restent accessibles sur cet appareil.","No se puede acceder a la clasificación. Tus récords siguen disponibles en este dispositivo.","Ranking indisponível. Seus recordes pessoais continuam neste dispositivo.","تعذّر الاتصال بلوحة الترتيب. ما زالت أرقامك القياسية متاحة على هذا الجهاز.","ランキングに接続できません。自己ベストはこの端末で確認できます。","无法连接排行榜。你仍可在本机查看个人最佳成绩。"],
 "Здесь пока нет результатов.":["No results yet.","Noch keine Ergebnisse.","Pas encore de résultats.","Aún no hay resultados.","Ainda não há resultados.","لا توجد نتائج بعد.","まだ記録がありません。","暂无成绩。"],
 "Имя, флаг и рекорды видны всем. Для проверки спринта сервер получает запись управления машиной.":["Your name, flag and records are public. The server verifies sprints using a log of your driving inputs.", "Name, Flagge und Rekorde sind öffentlich. Der Server prüft Sprints anhand deiner aufgezeichneten Fahrbefehle.", "Ton nom, ton drapeau et tes records sont publics. Le serveur vérifie les sprints à partir de tes commandes de conduite enregistrées.", "Tu nombre, bandera y récords son públicos. El servidor recibe tus acciones al volante para verificar los sprints.", "Seu nome, bandeira e recordes são públicos. O servidor recebe o registro dos comandos de direção para verificar os sprints.", "يرى الجميع اسمك وعلمك وأرقامك القياسية. يتلقى الخادم سجلّ تحكّمك بالسيارة للتحقّق من نتيجة السباق القصير.", "名前・国旗・記録は公開されます。スプリントの検証のため、車の操作記録をサーバーに送信します。", "你的名字、旗帜和纪录将公开。车辆操控记录会发送至服务器，用于验证冲刺赛成绩。"],
 "Гостевые старты считаем анонимно. Результаты остаются на устройстве.":["Guest starts are counted anonymously. Results stay on this device.", "Gaststarts zählen wir anonym. Ergebnisse bleiben auf diesem Gerät.", "Les départs des invités sont comptés anonymement. Les résultats restent sur cet appareil.", "Las salidas de invitados se cuentan de forma anónima. Los resultados se guardan en este dispositivo.", "As largadas de visitantes são contadas de forma anônima. Os resultados ficam neste dispositivo.", "نحسب انطلاقات الضيوف بشكل مجهول. تبقى النتائج على هذا الجهاز.", "ゲストのスタート回数は匿名で集計します。記録はこの端末にのみ保存されます。", "游客的发车次数会匿名统计。成绩仅保存在本机。"],
 "Публиковать мои рекорды":["Publish my records","Meine Rekorde veröffentlichen","Publier mes records","Publicar mis récords","Publicar meus recordes","نشر أرقامي القياسية","自己ベストを公開する","公开我的最佳成绩"],
 "Рекорды в этом браузере":["Records in this browser","Rekorde in diesem Browser","Records dans ce navigateur","Récords en este navegador","Recordes neste navegador","الأرقام القياسية في هذا المتصفح","このブラウザの記録","此浏览器中的成绩"],
 "Результат сохранён только на устройстве.":["Result saved on this device only.","Ergebnis nur auf diesem Gerät gespeichert.","Résultat enregistré uniquement sur cet appareil.","Resultado guardado solo en este dispositivo.","Resultado salvo apenas neste dispositivo.","حُفظت النتيجة على هذا الجهاز فقط.","記録はこの端末にのみ保存されました。","成绩仅保存在本机。"],
 "Общий рейтинг":["Global leaderboard","Weltweite Bestenliste","Classement mondial","Clasificación mundial","Ranking mundial","الترتيب العالمي","世界ランキング","全球排行榜"],
 "Показать ещё":["Show more","Mehr anzeigen","Afficher plus","Mostrar más","Mostrar mais","عرض المزيد","さらに表示","显示更多"],
 "Ваше место":["Your rank","Dein Rang","Ta place","Tu puesto","Sua posição","ترتيبك","あなたの順位","你的排名"],
 "{0} из {1}":["{0} of {1}","{0} von {1}","{0} sur {1}","{0} de {1}","{0} de {1}","{0} من {1}","{1} 人中 {0} 位","{1} 人中第 {0} 名"],
 "К моему месту":["Go to my rank","Zu meinem Rang","Voir ma place","Ir a mi puesto","Ver minha posição","انتقل إلى ترتيبي","自分の順位へ","查看我的排名"],
 "К лидерам":["Back to the top","Zur Spitze","Voir la tête du classement","Ver líderes","Ver líderes","الصدارة","トップへ","回到榜首"],
 "Ваша позиция":["Your rank","Dein Rang","Ta place","Tu posición","Sua posição","ترتيبك","あなたの順位","你的排名"],
 "Обновить таблицу":["Refresh leaderboard","Bestenliste aktualisieren","Actualiser le classement","Actualizar clasificación","Atualizar ranking","تحديث لوحة الترتيب","ランキングを更新","刷新排行榜"],
 "Место":["Rank","Platz","Rang","Puesto","Posição","المركز","順位","名次"],
 "Запись результата…":["Saving result…","Speichere Ergebnis…","Enregistrement du résultat…","Guardando resultado…","Salvando resultado…","جارٍ حفظ النتيجة…","記録を保存中…","正在保存成绩…"],
 "Выйти":["Exit","Verlassen","Quitter","Salir","Sair","خروج","退出","退出"]
};

// en, de, fr, es, pt-BR, ar, ja, zh-Hans
const phoneText={
 "Слайдер руля":["Steering slider","Lenkregler","Curseur de direction","Control de giro","Controle de direção","شريط التوجيه","ハンドルスライダー","转向滑杆"],
 "Слайдер газа":["Throttle slider","Gasregler","Curseur des gaz","Acelerador deslizante","Acelerador deslizante","شريط التسارع","アクセルスライダー","油门滑杆"],
 "Коснись или перетащи":["Tap or drag","Tippen oder ziehen","Touche ou déplace","Toca o arrastra","Toque ou arraste","اضغط أو اسحب","タップまたはドラッグ","轻点或拖动"],
 "Веди влево или вправо":["Slide left or right","Nach links oder rechts ziehen","Glisse à gauche ou à droite","Desliza a izquierda o derecha","Deslize para a esquerda ou direita","اسحب إلى اليمين أو اليسار","左右にスライド","左右滑动"],
 "Веди вверх для разгона":["Slide up to accelerate","Zum Beschleunigen hochziehen","Glisse vers le haut pour accélérer","Desliza hacia arriba para acelerar","Deslize para cima para acelerar","اسحب لأعلى للتسارع","上にスライドして加速","向上滑动加速"],
 "Игра без панелей Safari":["Play without Safari’s toolbars","Spielen ohne Safari-Leisten","Jouer sans les barres de Safari","Jugar sin las barras de Safari","Jogar sem as barras do Safari","اللعب من دون أشرطة سفاري","Safariのツールバーを隠して遊ぶ","隐藏 Safari 工具栏畅玩"],
 "Открой игру в Safari. Нажми «Поделиться» и выбери «На экран „Домой“».":[
  "Open the game in Safari. Tap Share, then Add to Home Screen.",
  "Öffne das Spiel in Safari. Tippe auf „Teilen“ und dann auf „Zum Home-Bildschirm“.",
  "Ouvre le jeu dans Safari. Touche « Partager », puis « Sur l’écran d’accueil ».",
  "Abre el juego en Safari. Toca «Compartir» y luego «Añadir a pantalla de inicio».",
  "Abra o jogo no Safari. Toque em Compartilhar e depois em Adicionar à Tela de Início.",
  "افتح اللعبة في سفاري. اضغط على «مشاركة»، ثم على «إضافة إلى الشاشة الرئيسية».",
  "Safariでゲームを開き、「共有」から「ホーム画面に追加」を選んでください。",
  "在 Safari 中打开游戏，轻点“共享”，然后选择“添加到主屏幕”。"
 ],
 "Если есть переключатель «Открыть как веб‑приложение», включи его. Нажми «Добавить» и запусти игру с иконки.":[
  "If you see Open as Web App, turn it on. Tap Add, then launch the game from its icon.",
  "Aktiviere „Als Web-App öffnen“, falls verfügbar. Tippe auf „Hinzufügen“ und starte das Spiel über das Symbol.",
  "Si l’option « Ouvrir comme app web » apparaît, active-la. Touche « Ajouter », puis lance le jeu depuis son icône.",
  "Si aparece «Abrir como app web», activa la opción. Toca «Añadir» y abre el juego desde su icono.",
  "Se a opção Abrir como App da Web aparecer, ative-a. Toque em Adicionar e abra o jogo pelo ícone.",
  "فعّل «فتح كتطبيق ويب» إذا ظهر لك. اضغط على «إضافة»، ثم شغّل اللعبة من أيقونتها.",
  "「Webアプリとして開く」があればオンにします。「追加」をタップして、アイコンからゲームを起動してください。",
  "如果看到“作为网页 App 打开”，请将其开启。轻点“添加”，然后从主屏幕上的图标启动游戏。"
 ],
 "Понятно":["Got it","Verstanden","Compris","Entendido","Entendi","فهمت","わかった","知道了"],
 "На экран «Домой»":["Add to Home Screen","Zum Home-Bildschirm","Sur l’écran d’accueil","Añadir a pantalla de inicio","Adicionar à Tela de Início","إضافة إلى الشاشة الرئيسية","ホーム画面に追加","添加到主屏幕"],
 "Открой игру в браузере":["Open the game in a browser","Spiel im Browser öffnen","Ouvre le jeu dans un navigateur","Abre el juego en el navegador","Abra o jogo no navegador","افتح اللعبة في المتصفح","ブラウザでゲームを開く","在浏览器中打开游戏"],
 "В этом окне полный экран недоступен. Открой ссылку в браузере телефона и попробуй снова.":[
  "This window doesn’t support full screen. Open the link in your phone’s browser and try again.",
  "In diesem Fenster ist kein Vollbild möglich. Öffne den Link im Browser deines Handys und versuche es erneut.",
  "Le plein écran est indisponible dans cette fenêtre. Ouvre le lien dans le navigateur de ton téléphone et réessaie.",
  "Esta ventana no admite la pantalla completa. Abre el enlace en el navegador del móvil y vuelve a intentarlo.",
  "Esta janela não oferece tela cheia. Abra o link no navegador do celular e tente de novo.",
  "وضع ملء الشاشة غير متاح في هذه النافذة. افتح الرابط في متصفح هاتفك وحاول مجددًا.",
  "このウインドウでは全画面表示にできません。スマートフォンのブラウザでリンクを開き、もう一度お試しください。",
  "此窗口不支持全屏。请在手机浏览器中打开链接后重试。"
 ],
 "Скопировать ссылку":["Copy link","Link kopieren","Copier le lien","Copiar enlace","Copiar link","نسخ الرابط","リンクをコピー","复制链接"],
 "Ссылка скопирована":["Link copied","Link kopiert","Lien copié","Enlace copiado","Link copiado","تم نسخ الرابط","リンクをコピーしました","链接已复制"],
 "Веди пальцем по стеклу":["Drag across the windshield","Über die Windschutzscheibe wischen","Glisse le doigt sur le pare-brise","Desliza el dedo por el parabrisas","Deslize o dedo pelo para-brisa","مرّر إصبعك على الزجاج الأمامي","フロントガラスを指でなぞる","在挡风玻璃上滑动"],
 "Удерживай газ":["Hold the throttle","Gas gedrückt halten","Maintiens « Accélérer »","Mantén pulsado «Acelerar»","Segure Acelerar","اضغط مطولًا على دواسة الوقود","アクセルを長押し","按住油门"],
 "Газ · вперёд":["Throttle · forward","Gas · vorwärts","Accélérer · avancer","Acelerar · avanzar","Acelerar · avançar","التسارع · للأمام","アクセル · 前進","油门 · 前进"],
 "Тормоз · задний ход":["Brake · reverse","Bremse · rückwärts","Freiner · reculer","Frenar · retroceder","Frear · ré","الفرملة · للخلف","ブレーキ · 後退","刹车 · 倒车"],
 "Помощь в управлении":["Driving assists","Fahrhilfen","Aides à la conduite","Ayudas a la conducción","Assistência de direção","مساعدة القيادة","運転アシスト","驾驶辅助"],
 "Сенсорное управление":["Touch controls","Touch-Steuerung","Commandes tactiles","Controles táctiles","Controles por toque","التحكم باللمس","タッチ操作","触控操作"],
 "Управление на экране":["On-screen controls","Bildschirmtasten","Commandes à l’écran","Controles en pantalla","Controles na tela","أزرار الشاشة","画面上のボタン","屏幕按键"],
 "Перетащи кнопку или коснись её":["Drag or tap a button","Taste ziehen oder antippen","Déplace ou touche un bouton","Arrastra o toca un botón","Arraste ou toque em um botão","اسحب زرًا أو اضغط عليه","ボタンをドラッグまたはタップ","拖动或轻点按键"],
 "Размер":["Size","Größe","Taille","Tamaño","Tamanho","الحجم","サイズ","大小"],
 "Прозрачность":["Transparency","Transparenz","Transparence","Transparencia","Transparência","الشفافية","透明度","透明度"],
 "Отмена":["Cancel","Abbrechen","Annuler","Cancelar","Cancelar","إلغاء","キャンセル","取消"],
 "Сохранить":["Save","Speichern","Enregistrer","Guardar","Salvar","حفظ","保存","保存"],
 "Поменять стороны":["Swap sides","Seiten tauschen","Inverser les côtés","Cambiar de lado","Inverter lados","تبديل الجانبين","左右を入れ替え","左右互换"],
 "Только на время игры":["This session only","Nur für diese Sitzung","Pour cette session","Solo esta sesión","Só nesta sessão","لهذه الجلسة فقط","今回のみ","仅本次生效"],
 "Кнопки со стрелками":["Arrow buttons","Pfeiltasten","Boutons fléchés","Botones de flecha","Botões de seta","أزرار الأسهم","矢印ボタン","方向键"],
 "Кнопки педалей":["Pedal buttons","Pedaltasten","Boutons des pédales","Botones de los pedales","Botões dos pedais","أزرار الدواسات","ペダルボタン","踏板按键"],
 "Кнопки внизу справа":["Bottom-right buttons","Tasten unten rechts","Boutons en bas à droite","Botones de abajo a la derecha","Botões no canto inferior direito","الأزرار أسفل اليمين","右下のボタン","右下角按钮"],
 "Повороты и торможение":["Steering and braking","Lenken und Bremsen","Direction et freinage","Giro y frenado","Direção e frenagem","التوجيه والفرملة","ステアリングとブレーキ","转向和制动"],
 "Кнопки внизу слева":["Bottom-left buttons","Tasten unten links","Boutons en bas à gauche","Botones de abajo a la izquierda","Botões no canto inferior esquerdo","الأزرار أسفل اليسار","左下のボタン","左下角按钮"],
 "Нажми на значок щёток":["Tap the wiper icon","Auf das Wischersymbol tippen","Touche l’icône des essuie-glaces","Toca el icono del limpiaparabrisas","Toque no ícone do limpador","اضغط على رمز المسّاحات","ワイパーのアイコンをタップ","轻点雨刷图标"],
 "Взмах щёток":["Wipe once","Einmal wischen","Un balayage","Una pasada","Uma passada","مسحة واحدة","ワイパーを1回作動","刮一次"],
 "Графика":["Graphics","Grafik","Graphismes","Gráficos","Gráficos","الرسومات","グラフィック","画面"]
};

 const dictionary={...phoneText,...padText,...menuText,...raceText,...driverText,...onlineText};
 const order=['ru','en','de','fr','es','pt','ar','ja','zh'];
 const languages={
  ru:['Русский','РУС','ru'],en:['English','EN','en'],de:['Deutsch','DE','de'],
  fr:['Français','FR','fr'],es:['Español','ES','es'],pt:['Português (Brasil)','PT','pt-BR'],
  ar:['العربية','عربي','ar'],ja:['日本語','日本語','ja'],zh:['简体中文','中文','zh-Hans']
 };
 const key='sever.desktop.language';
 const root=document.documentElement;
 function detect(){
   const list=[...(navigator.languages||[]),navigator.language];
   for(const name of list){
     const code=String(name||'').trim().toLowerCase().split(/[-_]/)[0];
     if(order.includes(code))return code;
   }
   return 'en';
 }
 let manual='',active='',decimal='.',words=Object.create(null);
 try{
   const stored=localStorage.getItem(key);
   if(order.includes(stored))manual=stored;
 }catch{}
 function tr(key,...values){
   const text=words[key]??key;
   if(!values.length)return text;
   return text.replace(/\{(\d+)\}/g,(_,i)=>String(values[i]));
 }
 function localNumber(n){return decimal==='.'?String(n):String(n).replace('.',decimal)}
 function unitText(n,unit){
   return localNumber(n)+(active==='ja'||active==='zh'?'':' ')+tr(unit);
 }
 function apply(){
   active=manual||detect();
   const column=order.indexOf(active)-1;
   words=Object.create(null);
   if(column>=0)for(const [k,row] of Object.entries(dictionary))words[k]=row[column];
   root.lang=languages[active][2];
   decimal=new Intl.NumberFormat(root.lang,{numberingSystem:'latn'}).formatToParts(1.1).find(x=>x.type==='decimal')?.value||'.';
   document.title='−34° · '+tr('Ралли и спринт')+' · v92 · Pioneer';
   document.getElementById('load').textContent=tr('Подготовка трассы…');
 }
 function select(code){
   manual=order.includes(code)?code:'';
   try{if(manual)localStorage.setItem(key,manual);else localStorage.removeItem(key)}catch{}
   apply();
 }
 apply();
 return {tr,localNumber,unitText,langCode:()=>active,has:k=>Object.hasOwn(dictionary,k),languages,
         selection:()=>manual,select,detect};
})();
window.northLocale=northLocale;
window.addEventListener("error",function(){let a=document.getElementById('load');if(a&&!a.hidden)a.textContent=northLocale.tr("Не удалось запустить 3D. Открой файл в Chrome с аппаратным ускорением WebGL 2.")})
