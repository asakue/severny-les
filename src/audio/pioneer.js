import { PRESET_STATIONS, parseMediaUrl } from "./radioStations.js";
import { setPanelVisible, isPanelOpen, openDialogAnimated, closeDialogAnimated, isDialogActive, playTabReveal } from "../game/uiMotion.js";

export function initPioneer() {
  if (window.pioneer) return window.pioneer;
const pioneerCopy = (() => {
    const codes = ["ru", "en", "de", "fr", "es", "pt", "ar", "ja", "zh"];
    const words = /* @__PURE__ */ Object.create(null);
    const rows = `
open|\u041E\u0442\u043A\u0440\u044B\u0442\u044C \u043C\u0430\u0433\u043D\u0438\u0442\u043E\u043B\u0443|Open stereo|Radio \xF6ffnen|Ouvrir l\u2019autoradio|Abrir la radio|Abrir o r\xE1dio|\u0641\u062A\u062D \u0627\u0644\u0645\u0633\u062C\u0644|\u30AB\u30FC\u30AA\u30FC\u30C7\u30A3\u30AA\u3092\u958B\u304F|\u6253\u5F00\u8F66\u8F7D\u97F3\u54CD
radio|\u041C\u0430\u0433\u043D\u0438\u0442\u043E\u043B\u0430 Pioneer|Pioneer stereo|Pioneer-Radio|Autoradio Pioneer|Radio Pioneer|R\xE1dio Pioneer|\u0645\u0633\u062C\u0644 Pioneer|Pioneer \u30AB\u30FC\u30AA\u30FC\u30C7\u30A3\u30AA|Pioneer \u8F66\u8F7D\u97F3\u54CD
sound|\u0417\u0432\u0443\u043A|Sound|Klang|Son|Sonido|Som|\u0627\u0644\u0635\u0648\u062A|\u97F3\u8CEA|\u97F3\u6548
close|\u0417\u0430\u043A\u0440\u044B\u0442\u044C|Close|Schlie\xDFen|Fermer|Cerrar|Fechar|\u0625\u063A\u0644\u0627\u0642|\u9589\u3058\u308B|\u5173\u95ED
seek|\u041F\u0435\u0440\u0435\u043C\u043E\u0442\u043A\u0430|Seek|Spulen|Position de lecture|Posici\xF3n|Posi\xE7\xE3o|\u0645\u0648\u0636\u0639 \u0627\u0644\u062A\u0634\u063A\u064A\u0644|\u518D\u751F\u4F4D\u7F6E|\u64AD\u653E\u8FDB\u5EA6
prev|\u041F\u0440\u0435\u0434\u044B\u0434\u0443\u0449\u0438\u0439 \u0442\u0440\u0435\u043A|Previous track|Vorheriger Titel|Titre pr\xE9c\xE9dent|Pista anterior|Faixa anterior|\u0627\u0644\u0645\u0642\u0637\u0639 \u0627\u0644\u0633\u0627\u0628\u0642|\u524D\u306E\u66F2|\u4E0A\u4E00\u9996
next|\u0421\u043B\u0435\u0434\u0443\u044E\u0449\u0438\u0439 \u0442\u0440\u0435\u043A|Next track|N\xE4chster Titel|Titre suivant|Pista siguiente|Pr\xF3xima faixa|\u0627\u0644\u0645\u0642\u0637\u0639 \u0627\u0644\u062A\u0627\u0644\u064A|\u6B21\u306E\u66F2|\u4E0B\u4E00\u9996
play|\u0412\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0441\u0442\u0438|Play|Abspielen|Lecture|Reproducir|Reproduzir|\u062A\u0634\u063A\u064A\u0644|\u518D\u751F|\u64AD\u653E
pause|\u041F\u0430\u0443\u0437\u0430|Pause|Pause|Pause|Pausa|Pausa|\u0625\u064A\u0642\u0627\u0641 \u0645\u0624\u0642\u062A|\u4E00\u6642\u505C\u6B62|\u6682\u505C
volume|\u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C|Volume|Lautst\xE4rke|Volume|Volumen|Volume|\u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u0635\u0648\u062A|\u97F3\u91CF|\u97F3\u91CF
trunk|\u0421\u0430\u0431\u0432\u0443\u0444\u0435\u0440 \u0432 \u0431\u0430\u0433\u0430\u0436\u043D\u0438\u043A\u0435|Trunk subwoofer|Subwoofer im Kofferraum|Caisson dans le coffre|Subwoofer del maletero|Subwoofer no porta-malas|\u0645\u0636\u062E\u0645 \u0627\u0644\u062C\u0647\u064A\u0631 \u0641\u064A \u0627\u0644\u0635\u0646\u062F\u0648\u0642|\u30C8\u30E9\u30F3\u30AF\u306E\u30B5\u30D6\u30A6\u30FC\u30D5\u30A1\u30FC|\u540E\u5907\u53A2\u4F4E\u97F3\u70AE
mute|\u0417\u0432\u0443\u043A \u0438\u0433\u0440\u044B \u0432\u044B\u043A\u043B\u044E\u0447\u0435\u043D. \u041F\u0440\u043E\u0432\u0435\u0440\u044C \u043E\u0431\u0449\u0443\u044E \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C.|Game audio is muted. Check master volume.|Spiel stummgeschaltet. Pr\xFCfe die Gesamtlautst\xE4rke.|Son du jeu coup\xE9. V\xE9rifie le volume g\xE9n\xE9ral.|El juego est\xE1 silenciado. Revisa el volumen general.|O jogo est\xE1 sem som. Verifique o volume geral.|\u0635\u0648\u062A \u0627\u0644\u0644\u0639\u0628\u0629 \u0645\u0643\u062A\u0648\u0645. \u062A\u062D\u0642\u0642 \u0645\u0646 \u0645\u0633\u062A\u0648\u0649 \u0627\u0644\u0635\u0648\u062A \u0627\u0644\u0639\u0627\u0645.|\u30B2\u30FC\u30E0\u306E\u97F3\u304C\u30AA\u30D5\u3067\u3059\u3002\u5168\u4F53\u306E\u97F3\u91CF\u3092\u3054\u78BA\u8A8D\u304F\u3060\u3055\u3044\u3002|\u6E38\u620F\u5DF2\u9759\u97F3\uFF0C\u8BF7\u68C0\u67E5\u4E3B\u97F3\u91CF\u3002
add|\u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u043C\u0443\u0437\u044B\u043A\u0443|Add music|Musik hinzuf\xFCgen|Ajouter de la musique|A\xF1adir m\xFAsica|Adicionar m\xFAsicas|\u0625\u0636\u0627\u0641\u0629 \u0645\u0648\u0633\u064A\u0642\u0649|\u66F2\u3092\u8FFD\u52A0|\u6DFB\u52A0\u97F3\u4E50
library|\u041C\u043E\u044F \u043C\u0443\u0437\u044B\u043A\u0430|My music|Meine Musik|Ma musique|Mi m\xFAsica|Minhas m\xFAsicas|\u0645\u0648\u0633\u064A\u0642\u0627\u064A|\u30DE\u30A4\u30DF\u30E5\u30FC\u30B8\u30C3\u30AF|\u6211\u7684\u97F3\u4E50
empty|\u0412\u044B\u0431\u0435\u0440\u0438 \u043C\u0443\u0437\u044B\u043A\u0443 \u043D\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0435|Choose music on this device|Musik auf dem Ger\xE4t ausw\xE4hlen|Choisis des titres sur cet appareil|Elige m\xFAsica de tu dispositivo|Escolha m\xFAsicas deste dispositivo|\u0627\u062E\u062A\u0631 \u0645\u0648\u0633\u064A\u0642\u0649 \u0645\u0646 \u062C\u0647\u0627\u0632\u0643|\u7AEF\u672B\u306E\u66F2\u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044|\u4ECE\u8BBE\u5907\u4E2D\u9009\u62E9\u97F3\u4E50
playing|\u0421\u0435\u0439\u0447\u0430\u0441 \u0438\u0433\u0440\u0430\u0435\u0442|Now playing|Jetzt l\xE4uft|En lecture|Reproduciendo|Tocando agora|\u0642\u064A\u062F \u0627\u0644\u062A\u0634\u063A\u064A\u0644|\u518D\u751F\u4E2D|\u6B63\u5728\u64AD\u653E
error|\u041E\u0448\u0438\u0431\u043A\u0430|Error|Fehler|Erreur|Error|Erro|\u062E\u0637\u0623|\u30A8\u30E9\u30FC|\u51FA\u9519
remove|\u0423\u0431\u0440\u0430\u0442\u044C \u0438\u0437 \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u0430|Remove from playlist|Aus Playlist entfernen|Retirer de la playlist|Quitar de la lista|Remover da playlist|\u0625\u0632\u0627\u0644\u0629 \u0645\u0646 \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644|\u30EA\u30B9\u30C8\u304B\u3089\u524A\u9664|\u4ECE\u64AD\u653E\u5217\u8868\u79FB\u9664
drop|\u041F\u0435\u0440\u0435\u0442\u0430\u0449\u0438 \u0441\u044E\u0434\u0430 \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u044B \u0438\u043B\u0438 \u0432\u044B\u0431\u0435\u0440\u0438 \u0438\u0445 \u043D\u0430 \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u0435.|Drop audio files here or choose them on your computer.|Ziehe Audiodateien hierher oder w\xE4hle sie auf dem Computer aus.|D\xE9pose des fichiers audio ici ou choisis-les sur ton ordinateur.|Arrastra aqu\xED los archivos de audio o el\xEDgelos en tu equipo.|Arraste os arquivos de \xE1udio ou selecione no computador.|\u0627\u0633\u062D\u0628 \u0627\u0644\u0645\u0644\u0641\u0627\u062A \u0627\u0644\u0635\u0648\u062A\u064A\u0629 \u0625\u0644\u0649 \u0647\u0646\u0627 \u0623\u0648 \u0627\u062E\u062A\u0631\u0647\u0627 \u0645\u0646 \u0627\u0644\u0643\u0645\u0628\u064A\u0648\u062A\u0631.|\u97F3\u697D\u30D5\u30A1\u30A4\u30EB\u3092\u3053\u3053\u306B\u30C9\u30ED\u30C3\u30D7\u3059\u308B\u304B\u3001\u30D1\u30BD\u30B3\u30F3\u304B\u3089\u9078\u3093\u3067\u304F\u3060\u3055\u3044\u3002|\u5C06\u97F3\u9891\u6587\u4EF6\u62D6\u5230\u6B64\u5904\uFF0C\u6216\u5728\u7535\u8111\u4E0A\u9009\u62E9\u3002
storage|\u041C\u0443\u0437\u044B\u043A\u0430 \u0445\u0440\u0430\u043D\u0438\u0442\u0441\u044F \u043D\u0430 \u044D\u0442\u043E\u043C \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0435.|Music is stored on this device.|Musik bleibt auf diesem Ger\xE4t.|La musique est stock\xE9e sur cet appareil.|La m\xFAsica se guarda en este dispositivo.|As m\xFAsicas ficam neste dispositivo.|\u062A\u064F\u062D\u0641\u0638 \u0627\u0644\u0645\u0648\u0633\u064A\u0642\u0649 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062C\u0647\u0627\u0632.|\u97F3\u697D\u306F\u3053\u306E\u7AEF\u672B\u306B\u4FDD\u5B58\u3055\u308C\u307E\u3059\u3002|\u97F3\u4E50\u4FDD\u5B58\u5728\u6B64\u8BBE\u5907\u4E0A\u3002
playPause|\u041F\u0443\u0441\u043A \u0438 \u043F\u0430\u0443\u0437\u0430|Play / pause|Start / Pause|Lecture / pause|Reproducir / pausar|Reproduzir / pausar|\u062A\u0634\u063A\u064A\u0644 \u0648\u0625\u064A\u0642\u0627\u0641 \u0645\u0624\u0642\u062A|\u518D\u751F\u30FB\u4E00\u6642\u505C\u6B62|\u64AD\u653E\uFF0F\u6682\u505C
tracks|\u0422\u0440\u0435\u043A\u0438|Tracks|Titel|Titres|Pistas|Faixas|\u0627\u0644\u0645\u0642\u0627\u0637\u0639|\u66F2\u9001\u308A|\u5207\u6B4C
zoom|\u0423\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0439 \u0432 \u0437\u0430\u0435\u0437\u0434\u0435 \u0434\u043B\u044F \u043F\u0440\u0438\u0431\u043B\u0438\u0436\u0435\u043D\u0438\u044F|Hold to zoom in while driving|Beim Fahren zum Zoomen halten|Maintiens en course pour zoomer|Mant\xE9n para acercar la radio en carrera|Segure na corrida para ampliar|\u0627\u0636\u063A\u0637 \u0645\u0637\u0648\u0644\u064B\u0627 \u0623\u062B\u0646\u0627\u0621 \u0627\u0644\u0642\u064A\u0627\u062F\u0629 \u0644\u0644\u062A\u0642\u0631\u064A\u0628|\u8D70\u884C\u4E2D\u306B\u9577\u62BC\u3057\u3067\u62E1\u5927|\u884C\u9A76\u65F6\u6309\u4F4F\u53EF\u653E\u5927
cabin|\u0417\u0432\u0443\u043A \u0432 \u0441\u0430\u043B\u043E\u043D\u0435|Cabin sound|Klang im Auto|Son \xE0 bord|Sonido interior|Som na cabine|\u0635\u0648\u062A \u0627\u0644\u0645\u0642\u0635\u0648\u0631\u0629|\u8ECA\u5185\u30B5\u30A6\u30F3\u30C9|\u8F66\u5185\u97F3\u6548
compare|\u0411\u0435\u0437 \u043E\u0431\u0440\u0430\u0431\u043E\u0442\u043A\u0438|Original audio|Originalton|Son d\u2019origine|Son original|Som original|\u0627\u0644\u0635\u0648\u062A \u0627\u0644\u0623\u0635\u0644\u064A|\u539F\u97F3\u3092\u8074\u304F|\u542C\u539F\u58F0
restore|\u0412\u0435\u0440\u043D\u0443\u0442\u044C \u043E\u0431\u0440\u0430\u0431\u043E\u0442\u043A\u0443|Restore effects|Effekte an|R\xE9activer les effets|Activar efectos|Ativar efeitos|\u0627\u0633\u062A\u0639\u0627\u062F\u0629 \u0627\u0644\u0645\u0624\u062B\u0631\u0627\u062A|\u52B9\u679C\u3092\u623B\u3059|\u6062\u590D\u97F3\u6548
driver|\u041C\u0435\u0441\u0442\u043E \u0432\u043E\u0434\u0438\u0442\u0435\u043B\u044F|Driver\u2019s seat|Fahrersitz|Si\xE8ge conducteur|Asiento del conductor|Banco do motorista|\u0645\u0642\u0639\u062F \u0627\u0644\u0633\u0627\u0626\u0642|\u904B\u8EE2\u5E2D|\u9A7E\u9A76\u5EA7
mine|\u041C\u043E\u0439 \u043F\u0440\u0435\u0441\u0435\u0442|My preset|Mein Profil|Mon pr\xE9r\xE9glage|Mi ajuste|Meu ajuste|\u0625\u0639\u062F\u0627\u062F\u064A|\u30DE\u30A4\u8A2D\u5B9A|\u6211\u7684\u9884\u8BBE
eq|\u042D\u043A\u0432\u0430\u043B\u0430\u0439\u0437\u0435\u0440|Equalizer|Equalizer|\xC9galiseur|Ecualizador|Equalizador|\u0645\u0639\u0627\u062F\u0644 \u0627\u0644\u0635\u0648\u062A|\u30A4\u30B3\u30E9\u30A4\u30B6\u30FC|\u5747\u8861\u5668
acoustics|\u0410\u043A\u0443\u0441\u0442\u0438\u043A\u0430 \u0441\u0430\u043B\u043E\u043D\u0430|Cabin acoustics|Innenraumakustik|Acoustique de l\u2019habitacle|Ac\xFAstica del habit\xE1culo|Ac\xFAstica da cabine|\u0635\u0648\u062A\u064A\u0627\u062A \u0627\u0644\u0645\u0642\u0635\u0648\u0631\u0629|\u8ECA\u5185\u306E\u97F3\u97FF|\u8F66\u5185\u58F0\u573A
save|\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u043A\u0430\u043A \u043C\u043E\u0439 \u043F\u0440\u0435\u0441\u0435\u0442|Save as my preset|Als mein Profil speichern|Enregistrer mon pr\xE9r\xE9glage|Guardar como mi ajuste|Salvar como meu ajuste|\u062D\u0641\u0638 \u0643\u0625\u0639\u062F\u0627\u062F \u0634\u062E\u0635\u064A|\u30DE\u30A4\u8A2D\u5B9A\u3068\u3057\u3066\u4FDD\u5B58|\u4FDD\u5B58\u4E3A\u6211\u7684\u9884\u8BBE
body|\u0420\u0435\u0437\u043E\u043D\u0430\u043D\u0441|Resonance|Resonanz|R\xE9sonance|Resonancia|Resson\xE2ncia|\u0627\u0644\u0631\u0646\u064A\u0646|\u5171\u9CF4|\u5171\u632F
space|\u041E\u0442\u0440\u0430\u0436\u0435\u043D\u0438\u044F|Reflections|Reflexionen|R\xE9flexions|Reflexiones|Reflexos|\u0627\u0644\u0627\u0646\u0639\u0643\u0627\u0633\u0627\u062A|\u53CD\u5C04\u97F3|\u53CD\u5C04\u58F0
rear|\u041F\u0435\u0440\u0435\u0434 / \u0437\u0430\u0434|Front / rear|Vorn / hinten|Avant / arri\xE8re|Del. / tras.|Frente / tr\xE1s|\u0623\u0645\u0627\u0645 / \u062E\u0644\u0641|\u524D\u5F8C|\u524D\uFF0F\u540E
pan|\u0411\u0430\u043B\u0430\u043D\u0441|Balance|Balance|Balance|Balance|Balan\xE7o|\u0627\u0644\u062A\u0648\u0627\u0632\u0646|\u5DE6\u53F3\u30D0\u30E9\u30F3\u30B9|\u5DE6\u53F3\u5E73\u8861
left|\u041B\u0435\u0432\u043E|Left|Links|Gauche|Izq.|Esq.|\u064A\u0633\u0627\u0631|\u5DE6|\u5DE6
right|\u041F\u0440\u0430\u0432\u043E|Right|Rechts|Droite|Der.|Dir.|\u064A\u0645\u064A\u0646|\u53F3|\u53F3
center|\u0426\u0435\u043D\u0442\u0440|Center|Mitte|Centre|Centro|Centro|\u0648\u0633\u0637|\u4E2D\u592E|\u5C45\u4E2D
sub|\u041C\u043E\u0449\u043D\u043E\u0441\u0442\u044C|Level|Pegel|Niveau|Nivel|N\xEDvel|\u0627\u0644\u0645\u0633\u062A\u0648\u0649|\u51FA\u529B|\u529F\u7387
off|\u0412\u044B\u043A\u043B.|Off|Aus|Non|No|N\xE3o|\u0625\u064A\u0642\u0627\u0641|\u30AA\u30D5|\u5173
rattle|\u0414\u0440\u0435\u0431\u0435\u0437\u0433|Rattle|Klappern|Vibrations|Vibraci\xF3n|Vibra\xE7\xE3o|\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632|\u30D3\u30D3\u308A\u97F3|\u9707\u98A4\u58F0
threshold|\u041F\u043E\u0440\u043E\u0433|Threshold|Schwelle|Seuil|Umbral|Limiar|\u0627\u0644\u0639\u062A\u0628\u0629|\u3057\u304D\u3044\u5024|\u9608\u503C
original|\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u044C\u043D\u044B\u0439 \u0437\u0432\u0443\u043A. \u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u044B.|Original sound. Your settings are unchanged.|Originalton. Deine Einstellungen bleiben erhalten.|Son d\u2019origine. Tes r\xE9glages sont conserv\xE9s.|Sonido original. Se conservan tus ajustes.|Som original. Seus ajustes foram mantidos.|\u0627\u0644\u0635\u0648\u062A \u0627\u0644\u0623\u0635\u0644\u064A. \u0625\u0639\u062F\u0627\u062F\u0627\u062A\u0643 \u0644\u0645 \u062A\u062A\u063A\u064A\u0631.|\u539F\u97F3\u3067\u518D\u751F\u4E2D\u3002\u8A2D\u5B9A\u306F\u5909\u308F\u308A\u307E\u305B\u3093\u3002|\u6B63\u5728\u64AD\u653E\u539F\u58F0\uFF0C\u8BBE\u7F6E\u4FDD\u6301\u4E0D\u53D8\u3002
active|\u0422\u0432\u043E\u0439 \u043F\u0440\u0435\u0441\u0435\u0442 \u0432\u043A\u043B\u044E\u0447\u0451\u043D \u0438 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D.|Your preset is active and saved.|Dein Profil ist aktiv und gespeichert.|Ton pr\xE9r\xE9glage est actif et enregistr\xE9.|Tu ajuste est\xE1 activo y guardado.|Seu ajuste est\xE1 ativo e salvo.|\u0625\u0639\u062F\u0627\u062F\u0643 \u0645\u0641\u0639\u0651\u0644 \u0648\u0645\u062D\u0641\u0648\u0638.|\u30DE\u30A4\u8A2D\u5B9A\u3092\u9069\u7528\u30FB\u4FDD\u5B58\u3057\u307E\u3057\u305F\u3002|\u5DF2\u542F\u7528\u5E76\u4FDD\u5B58\u4F60\u7684\u9884\u8BBE\u3002
live|\u0418\u0437\u043C\u0435\u043D\u044F\u0439 \u0437\u0432\u0443\u043A \u0432\u043E \u0432\u0440\u0435\u043C\u044F \u0432\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0434\u0435\u043D\u0438\u044F.|Adjust the sound as you listen.|Passe den Klang beim H\xF6ren an.|Ajuste le son pendant la lecture.|Ajusta el sonido mientras escuchas.|Ajuste o som enquanto ouve.|\u0639\u062F\u0651\u0644 \u0627\u0644\u0635\u0648\u062A \u0623\u062B\u0646\u0627\u0621 \u0627\u0644\u0627\u0633\u062A\u0645\u0627\u0639.|\u518D\u751F\u3057\u306A\u304C\u3089\u8ABF\u6574\u3067\u304D\u307E\u3059\u3002|\u53EF\u5728\u64AD\u653E\u65F6\u8C03\u6574\u97F3\u6548\u3002
keep|\u0421\u043E\u0445\u0440\u0430\u043D\u0438 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0434\u043B\u044F \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0438\u0445 \u0437\u0430\u043F\u0443\u0441\u043A\u043E\u0432.|Save these settings for next time.|Speichere die Einstellungen f\xFCr den n\xE4chsten Start.|Enregistre ces r\xE9glages pour la prochaine fois.|Guarda estos ajustes para la pr\xF3xima vez.|Salve os ajustes para a pr\xF3xima vez.|\u0627\u062D\u0641\u0638 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0644\u0644\u0645\u0631\u0629 \u0627\u0644\u0642\u0627\u062F\u0645\u0629.|\u6B21\u56DE\u3082\u4F7F\u3046\u306B\u306F\u8A2D\u5B9A\u3092\u4FDD\u5B58\u3057\u3066\u304F\u3060\u3055\u3044\u3002|\u4FDD\u5B58\u8BBE\u7F6E\uFF0C\u4E0B\u6B21\u542F\u52A8\u65F6\u4F7F\u7528\u3002
saved|\u041F\u0440\u0435\u0441\u0435\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D. \u041E\u043D \u0432\u043A\u043B\u044E\u0447\u0438\u0442\u0441\u044F \u043F\u0440\u0438 \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u043C \u0437\u0430\u043F\u0443\u0441\u043A\u0435.|Preset saved. It will load at startup.|Profil gespeichert. Es wird beim Start geladen.|Pr\xE9r\xE9glage enregistr\xE9 pour le prochain d\xE9marrage.|Ajuste guardado para el pr\xF3ximo inicio.|Ajuste salvo para a pr\xF3xima sess\xE3o.|\u062A\u0645 \u062D\u0641\u0638 \u0627\u0644\u0625\u0639\u062F\u0627\u062F \u0644\u0644\u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0642\u0627\u062F\u0645.|\u4FDD\u5B58\u3057\u307E\u3057\u305F\u3002\u6B21\u56DE\u3082\u3053\u306E\u8A2D\u5B9A\u3092\u4F7F\u3044\u307E\u3059\u3002|\u5DF2\u4FDD\u5B58\u9884\u8BBE\uFF0C\u4E0B\u6B21\u542F\u52A8\u65F6\u81EA\u52A8\u542F\u7528\u3002
temporary|\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u043F\u0440\u0435\u0441\u0435\u0442. \u041E\u043D \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442 \u0434\u043E \u0432\u044B\u0445\u043E\u0434\u0430.|Couldn\u2019t save. These settings last until you quit.|Speichern fehlgeschlagen. Das Profil gilt bis zum Beenden.|\xC9chec de l\u2019enregistrement. R\xE9glages valables pour cette session.|No se pudo guardar. El ajuste solo durar\xE1 esta sesi\xF3n.|N\xE3o foi poss\xEDvel salvar. O ajuste vale s\xF3 nesta sess\xE3o.|\u062A\u0639\u0630\u0631 \u0627\u0644\u062D\u0641\u0638. \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0645\u062A\u0627\u062D\u0629 \u062D\u062A\u0649 \u0627\u0644\u062E\u0631\u0648\u062C.|\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u8A2D\u5B9A\u306F\u4ECA\u56DE\u306E\u307F\u6709\u52B9\u3067\u3059\u3002|\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BBE\u7F6E\u4EC5\u6B64\u6B21\u6709\u6548\u3002
resume|\u041D\u0430\u0436\u043C\u0438 \xAB\u0412\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0441\u0442\u0438\xBB, \u0447\u0442\u043E\u0431\u044B \u0432\u0435\u0440\u043D\u0443\u0442\u044C \u0437\u0432\u0443\u043A.|Press play to resume audio.|Dr\xFCcke auf Wiedergabe, um fortzufahren.|Appuie sur lecture pour relancer le son.|Pulsa reproducir para volver a escuchar.|Toque em reproduzir para retomar o som.|\u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u062A\u0634\u063A\u064A\u0644 \u0644\u0627\u0633\u062A\u0626\u0646\u0627\u0641 \u0627\u0644\u0635\u0648\u062A.|\u518D\u751F\u30DC\u30BF\u30F3\u3067\u518D\u958B\u3067\u304D\u307E\u3059\u3002|\u70B9\u51FB\u64AD\u653E\u4EE5\u6062\u590D\u58F0\u97F3\u3002
playlistError|\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u0430.|Couldn\u2019t save playlist changes.|Playlist konnte nicht gespeichert werden.|Impossible d\u2019enregistrer la playlist.|No se pudo guardar la lista.|N\xE3o foi poss\xEDvel salvar a playlist.|\u062A\u0639\u0630\u0631 \u062D\u0641\u0638 \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644.|\u30D7\u30EC\u30A4\u30EA\u30B9\u30C8\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002|\u65E0\u6CD5\u4FDD\u5B58\u64AD\u653E\u5217\u8868\u3002
badFile|\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C \xAB{0}\xBB. \u0412\u044B\u0431\u0435\u0440\u0438 \u0434\u0440\u0443\u0433\u043E\u0439 \u0444\u0430\u0439\u043B.|Can\u2019t play \u201C{0}\u201D. Choose another file.|\u201E{0}\u201C l\xE4sst sich nicht abspielen. W\xE4hle eine andere Datei.|Lecture de \xAB {0} \xBB impossible. Choisis un autre fichier.|No se puede reproducir \xAB{0}\xBB. Elige otro archivo.|N\xE3o foi poss\xEDvel tocar \u201C{0}\u201D. Escolha outro arquivo.|\u062A\u0639\u0630\u0631 \u062A\u0634\u063A\u064A\u0644 \xAB{0}\xBB. \u0627\u062E\u062A\u0631 \u0645\u0644\u0641\u064B\u0627 \u0622\u062E\u0631.|\u300C{0}\u300D\u3092\u518D\u751F\u3067\u304D\u307E\u305B\u3093\u3002\u5225\u306E\u30D5\u30A1\u30A4\u30EB\u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044\u3002|\u65E0\u6CD5\u64AD\u653E\u201C{0}\u201D\uFF0C\u8BF7\u9009\u62E9\u5176\u4ED6\u6587\u4EF6\u3002
fallback|\u0410\u043A\u0443\u0441\u0442\u0438\u043A\u0430 \u0441\u0430\u043B\u043E\u043D\u0430 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430. \u0418\u0433\u0440\u0430\u0435\u0442 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B.|Cabin effects unavailable. Playing original audio.|Innenraumeffekte nicht verf\xFCgbar. Originalton aktiv.|Effets indisponibles. Lecture du son d\u2019origine.|Efectos no disponibles. Se reproduce el sonido original.|Efeitos indispon\xEDveis. Reproduzindo som original.|\u0645\u0624\u062B\u0631\u0627\u062A \u0627\u0644\u0645\u0642\u0635\u0648\u0631\u0629 \u063A\u064A\u0631 \u0645\u062A\u0627\u062D\u0629. \u064A\u064F\u0634\u063A\u0644 \u0627\u0644\u0635\u0648\u062A \u0627\u0644\u0623\u0635\u0644\u064A.|\u8ECA\u5185\u52B9\u679C\u304C\u4F7F\u3048\u306A\u3044\u305F\u3081\u3001\u539F\u97F3\u3067\u518D\u751F\u3057\u307E\u3059\u3002|\u8F66\u5185\u97F3\u6548\u4E0D\u53EF\u7528\uFF0C\u6B63\u5728\u64AD\u653E\u539F\u58F0\u3002
session|\u041F\u043B\u0435\u0439\u043B\u0438\u0441\u0442 \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0442\u043E\u043B\u044C\u043A\u043E \u0434\u043E \u0432\u044B\u0445\u043E\u0434\u0430 \u0438\u0437 \u0438\u0433\u0440\u044B.|This playlist lasts until you quit.|Die Playlist bleibt nur bis zum Beenden erhalten.|Playlist disponible pour cette session seulement.|La lista solo estar\xE1 disponible en esta sesi\xF3n.|A playlist s\xF3 vale para esta sess\xE3o.|\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644 \u0645\u062A\u0627\u062D\u0629 \u062D\u062A\u0649 \u0627\u0644\u062E\u0631\u0648\u062C \u0641\u0642\u0637.|\u30D7\u30EC\u30A4\u30EA\u30B9\u30C8\u306F\u4ECA\u56DE\u306E\u307F\u6709\u52B9\u3067\u3059\u3002|\u64AD\u653E\u5217\u8868\u4EC5\u672C\u6B21\u6709\u6548\u3002
choose|\u0412\u044B\u0431\u0435\u0440\u0438 \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B, \u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440 MP3, WAV, FLAC \u0438\u043B\u0438 OGG.|Choose an audio file such as MP3, WAV, FLAC or OGG.|W\xE4hle eine Audiodatei wie MP3, WAV, FLAC oder OGG.|Choisis un fichier audio (MP3, WAV, FLAC ou OGG).|Elige un archivo de audio como MP3, WAV, FLAC u OGG.|Escolha um arquivo de \xE1udio como MP3, WAV, FLAC ou OGG.|\u0627\u062E\u062A\u0631 \u0645\u0644\u0641\u064B\u0627 \u0635\u0648\u062A\u064A\u064B\u0627 \u0645\u062B\u0644 MP3 \u0623\u0648 WAV \u0623\u0648 FLAC \u0623\u0648 OGG.|MP3\u3001WAV\u3001FLAC\u3001OGG \u306A\u3069\u306E\u97F3\u58F0\u30D5\u30A1\u30A4\u30EB\u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044\u3002|\u8BF7\u9009\u62E9 MP3\u3001WAV\u3001FLAC \u6216 OGG \u7B49\u97F3\u9891\u6587\u4EF6\u3002
noSpace|\u041C\u0430\u043B\u043E \u043C\u0435\u0441\u0442\u0430. \u041D\u043E\u0432\u044B\u0435 \u0442\u0440\u0435\u043A\u0438 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B \u0434\u043E \u0432\u044B\u0445\u043E\u0434\u0430.|Low storage. New tracks are available until you quit.|Zu wenig Speicher. Neue Titel bleiben bis zum Beenden.|Stockage insuffisant. Nouveaux titres disponibles jusqu\u2019\xE0 la fermeture.|Falta espacio. Las pistas nuevas solo durar\xE1n esta sesi\xF3n.|Pouco espa\xE7o. Novas faixas s\xF3 duram at\xE9 sair.|\u0627\u0644\u0645\u0633\u0627\u062D\u0629 \u063A\u064A\u0631 \u0643\u0627\u0641\u064A\u0629. \u0627\u0644\u0645\u0642\u0627\u0637\u0639 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u0645\u062A\u0627\u062D\u0629 \u062D\u062A\u0649 \u0627\u0644\u062E\u0631\u0648\u062C.|\u5BB9\u91CF\u4E0D\u8DB3\u306E\u305F\u3081\u3001\u65B0\u3057\u3044\u66F2\u306F\u4ECA\u56DE\u306E\u307F\u6709\u52B9\u3067\u3059\u3002|\u7A7A\u95F4\u4E0D\u8DB3\uFF0C\u65B0\u66F2\u76EE\u4EC5\u672C\u6B21\u6709\u6548\u3002
scAdd|Добавить|Add|Hinzufügen|Ajouter|Añadir|Adicionar|إضافة|追加|添加
scPlaceholder|Ссылка: SoundCloud, Spotify, Яндекс Музыка или радио…|Link: SoundCloud, Spotify, Yandex Music or stream…|Link: SoundCloud, Spotify, Yandex Music oder Stream…|Lien : SoundCloud, Spotify, Yandex Music ou radio…|Enlace: SoundCloud, Spotify, Yandex Music o radio…|Link: SoundCloud, Spotify, Yandex Music ou rádio…|رابط SoundCloud أو Spotify أو Yandex أو بث…|SoundCloud / Spotify / Yandex / ストリームURL…|SoundCloud / Spotify / Yandex / 电台链接…
scBadUrl|Вставь ссылку SoundCloud, Spotify, Яндекс Музыки или прямой поток (.mp3/.aac).|Paste a SoundCloud, Spotify, Yandex Music, or direct stream URL (.mp3/.aac).|Füge einen SoundCloud-, Spotify-, Yandex- oder Stream-Link ein.|Colle un lien SoundCloud, Spotify, Yandex Music ou un flux audio.|Pega un enlace de SoundCloud, Spotify, Yandex Music o radio.|Cole um link SoundCloud, Spotify, Yandex Music ou rádio.|الصق رابط SoundCloud أو Spotify أو Yandex أو بث صوتي.|SoundCloud / Spotify / Yandex / 音声ストリームのURLを入力してください。|请粘贴 SoundCloud、Spotify、Yandex 或直链电台地址。
scNote|Браузер не пускает звук из чужого плеера напрямую — подтверди общий доступ к звуку вкладки один раз, чтобы работали EQ и сабвуфер.|Browsers block direct audio access to embedded players — allow tab audio once to route SoundCloud through the cabin EQ & subwoofer.|Browser blockieren direkten Audiozugriff auf Widgets — erlaube Tab-Audio einmalig für EQ & Subwoofer.|Le navigateur bloque l’accès direct au lecteur — autorise l’audio de l’onglet une fois pour l’EQ et le caisson.|El navegador bloquea el audio directo del widget: permite el audio de la pestaña una vez para el EQ y subwoofer.|O navegador bloquea o áudio direto do widget — permita o áudio da aba uma vez para usar EQ e subwoofer.|يمنع المتصفح قراءة صوت المشغّل مباشرة — اسمح بصوت التبويب مرة واحدة لتشغيل EQ ومضخم الجهير.|ブラウザの制限により直接処理できません。タブ音声を一度共有すると車内EQ・サブが有効になります。|浏览器限制直接读取外部播放器音频 — 授权一次标签页音频即可启用车内 EQ 与低音炮。
scCap|Саб/EQ (вкладка)|Sub/EQ (tab)|Sub/EQ (Tab)|Sub/EQ (onglet)|Sub/EQ (pestaña)|Sub/EQ (aba)|Sub/EQ (تبويب)|Sub/EQ (タブ)|Sub/EQ (标签页)
scCapStop|Стоп захвата EQ|Stop EQ capture|EQ-Aufnahme stoppen|Arrêter capture EQ|Detener captura EQ|Parar captura EQ|إيقاف التقاط EQ|EQ共有を停止|停止 EQ 捕获
scCapBtn|Подключить EQ и саб|Enable EQ & subwoofer|EQ & Subwoofer aktivieren|Activer EQ et caisson|Activar EQ y subwoofer|Ativar EQ e subwoofer|تفعيل EQ ومضخم الجهير|EQ・サブを有効化|启用 EQ 与低音炮
scCapOn|Сабвуфер и EQ салона активны — звук SoundCloud идёт через акустику Pioneer.|Cabin EQ & subwoofer active — SoundCloud audio is routed through Pioneer acoustics.|Innenraum-EQ & Subwoofer aktiv — SoundCloud läuft über Pioneer.|EQ et caisson actifs — SoundCloud passe par Pioneer.|EQ y subwoofer activos — SoundCloud pasa por Pioneer.|EQ e subwoofer ativos — SoundCloud passa pelo Pioneer.|مضخم الجهير وEQ نشطان — يمر صوت SoundCloud عبر Pioneer.|車内EQ・サブ有効 — SoundCloud音声をPioneerで処理中です。|车内 EQ 与低音炮已启用 — SoundCloud 正通过 Pioneer 处理。
scDspWait|Сейчас работает только громкость SoundCloud. Чтобы заработали EQ, акустика и сабвуфер, нажми кнопку и подтверди аудио этой вкладки.|Only SoundCloud volume is active right now. Click below and allow audio for this tab to enable EQ, acoustics & subwoofer.|Aktuell wirkt nur die SoundCloud-Lautstärke. Unten klicken und Tab-Audio erlauben für EQ & Subwoofer.|Seul le volume SoundCloud est actif. Clique ci-dessous et autorise l’audio de l’onglet pour l’EQ et le caisson.|Ahora solo funciona el volumen de SoundCloud. Pulsa abajo y permite el audio de esta pestaña para EQ y subwoofer.|Só o volume do SoundCloud está ativo agora. Clique abaixo e permita o áudio desta aba para EQ e subwoofer.|يعمل مستوى الصوت فقط الآن. اضغط أدناه واسمح بصوت التبويب لتفعيل EQ ومضخم الجهير.|現在は音量のみ有効です。下のボタンからタブ音声を許可するとEQ・サブが効きます。|当前仅 SoundCloud 音量生效，点击下方并允许此标签页音频即可启用 EQ 与低音炮。
scDspDenied|Доступ к аудио вкладки отклонён или заблокирован встроенным окном ({0}). Открой игру в обычном Chrome/Edge — или добавь локальный файл (MP3/WAV/FLAC).|Tab audio access was denied or blocked by an embedded browser ({0}). Open the game in Chrome/Edge — or add a local file (MP3/WAV/FLAC).|Tab-Audio wurde abgelehnt oder blockiert ({0}). Öffne das Spiel in Chrome/Edge — oder füge eine lokale Datei hinzu.|Accès audio refusé ou bloqué ({0}). Ouvre le jeu dans Chrome/Edge — ou ajoute un fichier local.|Acceso de audio denegado o bloqueado ({0}). Abre el juego en Chrome/Edge — o añade un archivo local.|Acesso de áudio negado ou bloqueado ({0}). Abra o jogo no Chrome/Edge — ou adicione um arquivo local.|تم رفض أو حظر صوت التبويب ({0}). افتح اللعبة في Chrome/Edge أو أضف ملفاً محلياً.|タブ音声が拒否またはブロックされました（{0}）。Chrome/Edgeで開くかローカル曲を追加してください。|标签页音频被拒绝或拦截（{0}），请在 Chrome/Edge 中打开或添加本地音频文件。
scDspActive|EQ, акустика и сабвуфер активно обрабатывают SoundCloud.|EQ, cabin acoustics & subwoofer are actively processing SoundCloud.|EQ, Akustik & Subwoofer verarbeiten SoundCloud aktiv.|EQ, acoustique et caisson traitent SoundCloud en direct.|EQ, acústica y subwoofer están procesando SoundCloud.|EQ, acústica e subwoofer estão processando o SoundCloud.|EQ ومضخم الجهير يعالجان SoundCloud الآن.|EQ・車内音響・サブウーファーでSoundCloudを処理中。|EQ、车内声场与低音炮正在实时处理 SoundCloud。
scCapNoAudio|Не передан звук. В окне браузера включи «Поделиться аудио вкладки».|No audio shared. Enable “Share tab audio” in the browser dialog.|Kein Audio geteilt. Aktiviere „Tab-Audio teilen“ im Dialog.|Aucun son partagé. Active « Partager l’audio de l’onglet ».|Sin audio compartido. Activa «Compartir audio de la pestaña».|Sem áudio compartilhado. Ative “Compartilhar áudio da aba”.|لم تتم مشاركة الصوت. فعّل «مشاركة صوت التبويب».|音声がありません。「タブの音声を共有」を有効にしてください。|未共享音频，请在浏览器弹窗中勾选“共享标签页音频”。
scCapUnsupported|Захват аудио вкладки не поддерживается в этом браузере. Используй Chrome/Edge или локальные файлы.|Tab audio capture isn’t supported in this browser. Use Chrome/Edge or local files.|Tab-Audio-Aufnahme wird hier nicht unterstützt. Nutze Chrome/Edge oder lokale Dateien.|Capture audio d’onglet non prise en charge ici. Utilise Chrome/Edge ou des fichiers locaux.|Captura de audio de pestaña no compatible aquí. Usa Chrome/Edge o archivos locales.|Captura de áudio da aba não suportada aqui. Use Chrome/Edge ou arquivos locais.|التقاط صوت التبويب غير مدعوم هنا. استخدم Chrome/Edge أو ملفات محلية.|このブラウザはタブ音声共有に非対応です。Chrome/Edgeかローカル曲を使用してください。|当前浏览器不支持标签页音频捕获，请使用 Chrome/Edge 或本地文件。
scTapPlay|Если звук не стартовал автоматически — нажми Play прямо в плеере SoundCloud ниже.|If playback didn’t start automatically, click Play directly in the SoundCloud player below.|Falls die Wiedergabe nicht startet, klicke unten im SoundCloud-Player auf Play.|Si la lecture ne démarre pas, clique sur Play dans le lecteur SoundCloud ci-dessous.|Si no empieza solo, pulsa Play en el reproductor de SoundCloud abajo.|Se não iniciar sozinho, clique em Play no player SoundCloud abaixo.|إذا لم يبدأ التشغيل تلقائياً، اضغط Play داخل مشغّل SoundCloud أدناه.|自動再生されない場合は下のSoundCloudプレーヤーのPlayを押してください。|若未自动播放，请直接点击下方 SoundCloud 播放器中的播放按钮。
scOffline|Не удалось загрузить плеер SoundCloud. Проверь интернет.|Couldn’t load the SoundCloud player. Check your connection.|SoundCloud-Player konnte nicht geladen werden. Verbindung prüfen.|Impossible de charger SoundCloud. Vérifie ta connexion.|No se pudo cargar SoundCloud. Revisa tu conexión.|Não foi possível carregar o SoundCloud. Verifique a conexão.|تعذّر تحميل مشغّل SoundCloud. تحقّق من الاتصال.|SoundCloudプレーヤーを読み込めませんでした。接続を確認してください。|无法加载 SoundCloud 播放器，请检查网络连接。
scSource|SoundCloud|SoundCloud|SoundCloud|SoundCloud|SoundCloud|SoundCloud|SoundCloud|SoundCloud|SoundCloud
radioSource|FM РАДИО · LIVE|FM RADIO · LIVE|FM-RADIO · LIVE|RADIO FM · LIVE|RADIO FM · LIVE|RÁDIO FM · LIVE|راديو FM · مباشر|FMラジオ · LIVE|FM 电台 · LIVE
spotifySource|Spotify|Spotify|Spotify|Spotify|Spotify|Spotify|Spotify|Spotify|Spotify
yandexSource|Яндекс Музыка|Yandex Music|Yandex Music|Yandex Music|Yandex Music|Yandex Music|ياندكس ميوزيك|Yandex Music|Yandex Music
radioError|Не удалось подключиться к радиопотоку ({0}). Попробуй другую станцию.|Couldn’t connect to radio stream ({0}). Try another station.|Radiostream nicht erreichbar ({0}). Anderen Sender wählen.|Flux radio indisponible ({0}). Essaie une autre station.|No se pudo conectar a la radio ({0}). Prueba otra estación.|Não foi possível conectar à rádio ({0}). Tente outra estação.|تعذر الاتصال بالبث ({0}). جرّب محطة أخرى.|ラジオに接続できませんでした ({0})。別の局をお試しください。|无法连接电台流 ({0})，请尝试其他电台。
duplicate|\u042D\u0442\u0438 \u0442\u0440\u0435\u043A\u0438 \u0443\u0436\u0435 \u0432 \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u0435.|These tracks are already in the playlist.|Diese Titel sind bereits in der Playlist.|Ces titres sont d\xE9j\xE0 dans la playlist.|Las pistas ya est\xE1n en la lista.|As faixas j\xE1 est\xE3o na playlist.|\u0627\u0644\u0645\u0642\u0627\u0637\u0639 \u0645\u0648\u062C\u0648\u062F\u0629 \u0628\u0627\u0644\u0641\u0639\u0644 \u0641\u064A \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644.|\u3053\u306E\u66F2\u306F\u8FFD\u52A0\u6E08\u307F\u3067\u3059\u3002|\u8FD9\u4E9B\u66F2\u76EE\u5DF2\u5728\u5217\u8868\u4E2D\u3002
warmth|Аналог / Лента|Analog / Tape|Analog / Band|Analogique / Bande|Analógico / Cinta|Analógico / Fita|تناظري / شريط|アナログ / テープ|模拟 / 磁带
`;
    for (const row of rows.trim().split("\n")) {
      const [key, ...text] = row.split("|");
      words[key] = Object.fromEntries(codes.map((code, i) => [code, text[i]]));
    }
    return (key, arg) => {
      const entry = words[key];
      const str = entry?.[northLocale.langCode()] ?? entry?.ru ?? String(key);
      return str.replace("{0}", () => arg ?? "");
    };
  })();
  window.pioneer = (() => {
    const host = document.createElement("div");
    host.id = "pioneer-player";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>:host{all:initial;color-scheme:dark;pointer-events:auto;font:13.5px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#f1eee9;--pio-amber:#ff8d4a;--pio-amber-hi:#ffd0a6;--pio-red:#ff4c3b;--pio-ice:#bce7ff;--pio-lcd:#05080b;--pio-well:#080b0f;--pio-rim:rgba(255,255,255,.12);--pio-mono:ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,monospace}
*{box-sizing:border-box}
button,input{font:inherit;color:inherit;cursor:pointer}
button{background:linear-gradient(180deg,#252a31 0%,#171b20 100%);border:1px solid rgba(255,255,255,.13);border-radius:6px;display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:0 12px;box-shadow:inset 0 1px 0 rgba(255,255,255,.09),0 2px 4px rgba(0,0,0,.45);transition:background .14s,border-color .14s,color .14s,transform .08s,box-shadow .14s}
button:disabled,input:disabled{opacity:.38;cursor:default}
button:enabled:hover{background:linear-gradient(180deg,#2e343c 0%,#1f242b 100%);border-color:rgba(255,255,255,.26)}
button:enabled:active{transform:translateY(1px);box-shadow:inset 0 2px 4px rgba(0,0,0,.55)}
button:focus-visible,input:focus-visible{outline:2px solid var(--pio-amber);outline-offset:2px}
[hidden]{display:none!important}
kbd{font:600 11px/1.1 var(--pio-mono);background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.24);border-bottom-width:2px;border-radius:4px;padding:2px 5px;color:#e3e7ec}

/* Detachable-faceplate floating trigger */
#open{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:1010;gap:10px;height:38px;padding:0 15px;border-radius:8px;font:italic 800 14px/1 Arial,sans-serif;letter-spacing:.02em;background:repeating-linear-gradient(0deg,rgba(255,255,255,.018) 0 1px,transparent 1px 3px),linear-gradient(180deg,#262b31,#101317 70%,#0a0c0f);border:1px solid rgba(255,255,255,.2);border-bottom:2px solid #040507;color:#f5f2ed;box-shadow:0 8px 28px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,255,255,.16)}
#open span{color:var(--pio-amber);font:700 16px/1 sans-serif;text-shadow:0 0 10px rgba(255,141,74,.6)}
#open kbd{font-style:normal;font-weight:600;margin-left:2px}
#open:hover{border-color:rgba(255,162,98,.55);background:repeating-linear-gradient(0deg,rgba(255,255,255,.022) 0 1px,transparent 1px 3px),linear-gradient(180deg,#2f241f,#151211 75%,#0c0a09)}

/* Authentic Single-DIN Brushed-Aluminum & Smoked-Acrylic Car Head Unit */
dialog{position:relative;background:radial-gradient(circle at 12px 12px,rgba(255,255,255,.16) 0 1.4px,#0b0d10 1.8px 3px,transparent 3.4px),radial-gradient(circle at calc(100% - 12px) 12px,rgba(255,255,255,.16) 0 1.4px,#0b0d10 1.8px 3px,transparent 3.4px),radial-gradient(circle at 12px calc(100% - 12px),rgba(255,255,255,.14) 0 1.4px,#0b0d10 1.8px 3px,transparent 3.4px),radial-gradient(circle at calc(100% - 12px) calc(100% - 12px),rgba(255,255,255,.14) 0 1.4px,#0b0d10 1.8px 3px,transparent 3.4px),repeating-linear-gradient(0deg,rgba(255,255,255,.014) 0 1px,transparent 1px 2px),linear-gradient(180deg,#2c3138 0%,#191d22 6%,#121519 42%,#0d1014 90%,#080a0d 100%);box-shadow:0 36px 110px rgba(0,0,0,.86),0 0 0 1px #030406,0 0 0 2px rgba(255,255,255,.08),inset 0 1px 0 rgba(255,255,255,.22),inset 0 -2px 0 rgba(0,0,0,.9);border:1px solid #040507;color:inherit;max-height:96dvh;width:min(820px,96vw);padding:0;border-radius:11px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.2) transparent}
dialog::backdrop{background:radial-gradient(ellipse at 50% 45%,rgba(5,8,12,.68),rgba(1,2,4,.88))}
section{padding:0 18px 14px}

/* Top Faceplate Trim & Unboxed Silkscreen Brand Header */
header,.top,#controls,label,#keys{display:flex;align-items:center;gap:10px}
header{gap:10px;margin:0 -18px 11px;padding:9px 24px 9px;background:linear-gradient(180deg,#343a42 0%,#1d2127 52%,#14171c 100%);border-bottom:1px solid #040507;box-shadow:inset 0 1px 0 rgba(255,255,255,.24),0 1px 0 rgba(255,255,255,.09)}
header strong{font:italic 900 20px/1 Arial,sans-serif;letter-spacing:-1.1px;transform:scaleX(1.13);transform-origin:left;margin-right:12px;color:#f7f6f3;text-shadow:0 1px 0 rgba(0,0,0,.95)}
header small{font:600 10px/1 var(--pio-mono);letter-spacing:.16em;color:#8e97a3;padding:0;border:0;background:none;text-shadow:0 1px 0 rgba(0,0,0,.8)}
header small:before{content:"·";margin-right:8px;color:rgba(255,255,255,.26)}
#sound{margin-left:auto;gap:6px;min-height:28px;padding:0 11px;font:650 10.5px/1 var(--pio-mono);letter-spacing:.06em;text-transform:uppercase;color:#d6dce4;border-radius:5px;border-bottom:2px solid #050608}
#sound svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round}
#sound[aria-expanded=true],#sound:enabled:hover{color:var(--pio-amber-hi);background:linear-gradient(180deg,#382117,#1d110c);border-color:rgba(255,141,74,.62);border-bottom-color:var(--pio-amber);box-shadow:0 0 12px rgba(255,120,52,.22),inset 0 1px 0 rgba(255,200,150,.18)}
#close{margin-left:2px;width:28px;height:28px;min-height:28px;padding:0;font:400 19px/1 sans-serif;border-radius:5px;background:linear-gradient(180deg,#262b32,#15181c);border:1px solid rgba(255,255,255,.12);border-bottom:2px solid #050608;color:#c5ccd6}
#close:hover{color:#fff;border-color:rgba(255,112,92,.55);background:linear-gradient(180deg,#3b1f1c,#221210)}

/* Recessed Smoked-Acrylic Dot-Matrix VFD / OLED Display Window */
#glass{position:relative;margin:0 0 10px;padding:10px 15px 10px;border-radius:6px;border:2px solid #040507;background:repeating-linear-gradient(0deg,rgba(255,255,255,.02) 0 1px,transparent 1px 2px),radial-gradient(ellipse at 16% 0%,rgba(255,146,72,.13),transparent 54%),radial-gradient(ellipse at 92% 100%,rgba(92,188,255,.08),transparent 50%),linear-gradient(180deg,#080c12 0%,#030508 66%,#06090e 100%);box-shadow:inset 0 4px 16px rgba(0,0,0,.96),inset 0 0 32px rgba(0,0,0,.88),0 1px 0 rgba(255,255,255,.16),0 -1px 0 rgba(0,0,0,.95);overflow:hidden}
#glass:before{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(170deg,rgba(255,255,255,.075) 0%,rgba(255,255,255,.012) 24%,transparent 30%)}
.top{justify-content:space-between;color:#95a8ba;font:600 10.5px/1.15 var(--pio-mono);letter-spacing:.09em;font-variant-numeric:tabular-nums;position:relative;z-index:1}
#source{color:var(--pio-amber);text-transform:uppercase;text-shadow:0 0 10px rgba(255,141,74,.45)}
#position{color:#9ab6c8}
#song{position:relative;z-index:1;font:600 18px/1.2 var(--pio-mono),-apple-system,"Segoe UI",sans-serif;letter-spacing:.015em;color:#fff7ee;text-shadow:0 0 12px rgba(255,204,158,.28);margin:6px 0 8px;max-height:46px;overflow:auto;overflow-wrap:anywhere;user-select:text;scrollbar-width:thin}

/* 28-segment VFD Peak-Hold VU Spectrum Bar */
#meter{position:relative;z-index:1;display:flex;align-items:center;gap:2px;height:12px;padding:2px 4px;margin:0 0 7px;border-radius:3px;background:rgba(0,0,0,.68);border:1px solid rgba(255,255,255,.06)}
#meter i{height:100%;flex:1;background:#161c22;border-radius:1px}
#meter .lit{background:linear-gradient(180deg,#ffbc7d,#ff7230);box-shadow:0 0 6px rgba(255,114,48,.5)}
#meter .hold{background:#fff2e0;box-shadow:0 0 6px rgba(255,232,204,.65)}
#meter i.lit:nth-last-child(-n+4){background:linear-gradient(180deg,#ff7768,#ff3326);box-shadow:0 0 7px rgba(255,51,38,.62)}

/* Hardware deck range inputs */
input[type=range]{appearance:none;-webkit-appearance:none;background:transparent;accent-color:var(--pio-amber)}
input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:#181e25;border:1px solid rgba(255,255,255,.08);box-shadow:inset 0 1px 2px rgba(0,0,0,.88)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:12px;height:12px;margin-top:-5px;border-radius:50%;background:radial-gradient(circle at 38% 32%,#fff,#d5d9de 58%,#7e8690);border:1px solid #090b0d;box-shadow:0 1px 4px rgba(0,0,0,.85),0 0 0 1px rgba(255,160,96,.42)}
input[type=range]::-moz-range-track{height:4px;border-radius:2px;background:#181e25;border:1px solid rgba(255,255,255,.08)}
input[type=range]::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#e6e8ec;border:1px solid #090b0d;box-shadow:0 1px 4px rgba(0,0,0,.85)}
#seek{flex:1;min-width:0;height:16px;position:relative;z-index:1}
#seek::-webkit-slider-runnable-track{height:3px;background:#1a232b;border-color:rgba(160,210,245,.15)}
#seek::-webkit-slider-thumb{width:10px;height:10px;margin-top:-4px;background:var(--pio-amber-hi);border-color:var(--pio-amber);box-shadow:0 0 8px rgba(255,141,74,.7)}
#clock{min-width:40px;text-align:right;color:var(--pio-ice);text-shadow:0 0 8px rgba(130,210,255,.35)}

/* Physical Transport Deck + Knurled Rotary Volume Encoder Dial */
#controls{justify-content:space-between;margin:0 0 9px;padding:7px 12px;gap:12px;border-radius:8px;background:linear-gradient(180deg,#15191e,#0b0d10);border:1px solid rgba(255,255,255,.09);box-shadow:inset 0 2px 6px rgba(0,0,0,.7),0 1px 0 rgba(255,255,255,.07)}
.transport{display:flex;align-items:center;gap:8px}
svg{width:16px;fill:currentColor}
#controls button{padding:0;width:33px;height:33px;min-height:33px;border-radius:50%;background:radial-gradient(circle at 40% 24%,#353c45,#171b20 72%);border:1px solid rgba(255,255,255,.17);box-shadow:0 3px 6px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.22)}
#controls button:enabled:hover{border-color:rgba(255,168,108,.6);color:var(--pio-amber-hi)}
#toggle{width:42px!important;height:42px!important;min-height:42px!important;background:radial-gradient(circle at 38% 28%,#ffa366,#e95729 68%,#a43214)!important;border:1px solid rgba(255,222,190,.6)!important;color:#170a05!important;box-shadow:0 0 0 2px #090b0e,0 0 0 3px rgba(255,126,64,.48),0 4px 16px rgba(255,96,42,.36),inset 0 1px 1px rgba(255,255,255,.45)!important}
#toggle:enabled:hover{background:radial-gradient(circle at 38% 28%,#ffb482,#f56c3a 68%,#b93b18)!important;box-shadow:0 0 0 2px #090b0e,0 0 0 3px rgba(255,152,92,.68),0 4px 20px rgba(255,108,48,.5),inset 0 1px 1px rgba(255,255,255,.55)!important}

.volDeck{display:flex;align-items:center;gap:12px;margin-left:auto;direction:ltr}
#volKnob{--vol-deg:121deg;--vol-pct:45%;position:relative;width:44px;height:44px;flex:0 0 44px;border-radius:50%;cursor:ns-resize;touch-action:none;background:conic-gradient(from 225deg,rgba(255,141,74,.92) 0deg,rgba(255,204,152,.95) var(--vol-deg),rgba(255,255,255,.09) var(--vol-deg),rgba(255,255,255,.09) 270deg,transparent 270deg);padding:3px;box-shadow:0 2px 10px rgba(0,0,0,.78),0 0 10px rgba(255,130,62,.14)}
#volKnob:before{content:"";position:absolute;inset:3px;border-radius:50%;background:repeating-conic-gradient(#343a43 0deg 6deg,#1d2127 6deg 12deg);box-shadow:inset 0 1px 1px rgba(255,255,255,.28),inset 0 -2px 4px rgba(0,0,0,.85)}
#volKnob:after{content:"";position:absolute;inset:7px;border-radius:50%;background:radial-gradient(circle at 35% 28%,#3b424c,#15181d 68%,#0c0e11 100%);border:1px solid rgba(255,255,255,.16);box-shadow:0 2px 5px rgba(0,0,0,.8),inset 0 1px 0 rgba(255,255,255,.2)}
#volKnob i{position:absolute;inset:7px;z-index:2;border-radius:50%;transform:rotate(var(--knob-rot,-13deg));pointer-events:none;transition:transform .04s linear}
#volKnob i:before{content:"";position:absolute;left:50%;top:3px;width:3px;height:8px;border-radius:99px;transform:translateX(-50%);background:var(--pio-amber-hi);box-shadow:0 0 6px var(--pio-amber)}
#volKnob:hover{box-shadow:0 2px 12px rgba(0,0,0,.82),0 0 14px rgba(255,141,74,.32)}

#controls label{margin-left:0;padding:5px 10px 5px 11px;border-radius:6px;background:#07090c;border:1px solid rgba(255,255,255,.09);box-shadow:inset 0 2px 5px rgba(0,0,0,.78);color:#9aa3b0;font:600 10px/1 var(--pio-mono);letter-spacing:.06em;text-transform:uppercase;gap:8px}
#gain{width:110px;height:16px}
#gainText{min-width:34px;text-align:right;color:var(--pio-amber-hi);font:700 11.5px/1 var(--pio-mono);font-variant-numeric:tabular-nums}

/* Backlit DIN Source Selector Strip */
#srcTabs{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin:7px 0 8px;padding:3px;border-radius:6px;background:#07090c;border:1px solid rgba(255,255,255,.09);box-shadow:inset 0 2px 5px rgba(0,0,0,.85)}
#srcTabs button{position:relative;height:29px;min-height:29px;border:1px solid transparent;border-radius:4px;background:transparent;box-shadow:none;color:#8e98a5;font:700 10.5px/1 var(--pio-mono);letter-spacing:.06em;text-transform:uppercase}
#srcTabs button:hover{color:#e9eef4;background:rgba(255,255,255,.05)}
#srcTabs button[aria-selected=true]{background:linear-gradient(180deg,#2c1e18,#18110e);border-color:rgba(255,141,74,.38);color:#ffe0c2;box-shadow:inset 0 1px 0 rgba(255,200,150,.15)}
#srcTabs button[aria-selected=true]:after{content:"";position:absolute;left:22%;right:22%;bottom:2px;height:2px;border-radius:99px;background:var(--pio-amber);box-shadow:0 0 8px rgba(255,141,74,.9)}
.srcPane[hidden]{display:none!important}

/* Physical Numbered FM Preset Memory Keys (5x2 bank on normal DIN, 3x4 in wide EQ mode) */
#fmGrid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;max-height:none;overflow:visible;padding:2px 0}
.fmCard{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-height:0;padding:6px 9px 9px;border-radius:5px;border:1px solid rgba(255,255,255,.11);border-bottom:2px solid #040507;background:linear-gradient(180deg,#23282f 0%,#12161b 100%);color:#e7ecf2;text-align:left;cursor:pointer;min-width:0;box-shadow:inset 0 1px 0 rgba(255,255,255,.09)}
.fmCard:after{content:"";position:absolute;left:24%;right:24%;bottom:3px;height:2px;border-radius:99px;background:rgba(255,255,255,.08);transition:background .14s,box-shadow .14s}
.fmCard:hover{border-color:rgba(255,255,255,.28);background:linear-gradient(180deg,#2a313a 0%,#161b21 100%)}
.fmCard:hover:after{background:rgba(255,168,108,.45)}
.fmCard.active{border-color:rgba(255,141,74,.65);background:linear-gradient(180deg,#301e16 0%,#150e0c 100%);box-shadow:inset 0 1px 0 rgba(255,200,150,.2),0 0 14px rgba(255,112,48,.16)}
.fmCard.active:after{left:16%;right:16%;background:var(--pio-amber);box-shadow:0 0 8px rgba(255,141,74,.95)}
.fmTop{display:flex;align-items:center;justify-content:space-between;width:100%;gap:5px}
.fmFreq{font:700 11.5px/1 var(--pio-mono);color:var(--pio-amber);letter-spacing:.03em;font-variant-numeric:tabular-nums}
.fmCard.active .fmFreq{color:var(--pio-amber-hi);text-shadow:0 0 8px rgba(255,141,74,.5)}
.fmTag{font:700 10px/1 var(--pio-mono);padding:0;border:0;background:none;color:#6e7886;letter-spacing:.04em;font-variant-numeric:tabular-nums}
.fmCard.active .fmTag{color:#ffcf9f}
.fmName{font:600 11.5px/1.18 -apple-system,"Segoe UI",sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%}
.fmGenre{font:400 10px/1.12 -apple-system,"Segoe UI",sans-serif;color:#8a94a2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%}

/* Recessed Streaming AUX / URL Slot */
.svcPills{display:flex;gap:12px;flex-wrap:wrap;margin:2px 0 8px;padding:0 2px}
.svcPill{display:inline-flex;align-items:center;gap:5px;font:600 10px/1.2 var(--pio-mono);letter-spacing:.03em;color:#a5aeb9;text-transform:uppercase}
.svcPill:before{content:"";width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.85}
.svcPill.sc{color:#ffaa7e}
.svcPill.sp{color:#7ee2a0}
.svcPill.ym{color:#f5db7a}
.svcPill.fm{color:#86d4f8}

#scRow{display:flex;gap:6px;flex-wrap:wrap}
#scUrl{flex:1 1 180px;min-width:0;height:36px;padding:0 11px;border-radius:5px;border:1px solid rgba(255,255,255,.15);background:var(--pio-lcd);box-shadow:inset 0 2px 6px rgba(0,0,0,.85);color:#f5f0e9;font:12.5px var(--pio-mono);cursor:text}
#scUrl:focus{outline:none;border-color:var(--pio-amber);box-shadow:inset 0 2px 6px rgba(0,0,0,.85),0 0 0 2px rgba(255,141,74,.22)}
#scAdd{flex:none;height:36px;padding:0 14px;border-radius:5px;border:1px solid rgba(255,141,74,.5);background:linear-gradient(180deg,#3d2318,#22130d);color:var(--pio-amber-hi);font:650 11.5px/1 var(--pio-mono);text-transform:uppercase;letter-spacing:.05em}
#scAdd:hover{background:linear-gradient(180deg,#4c2c1e,#2c1810);border-color:var(--pio-amber)}
#scCap{flex:1 0 100%;height:34px;gap:7px;font:600 11.5px/1 var(--pio-mono);border-color:rgba(255,141,74,.45);color:var(--pio-amber-hi);background:rgba(255,126,56,.1)}
#scCap[aria-pressed=true]{background:rgba(34,197,94,.16);border-color:rgba(34,197,94,.65);color:#bbf7d0}
#scCap:before{content:"";width:7px;height:7px;border-radius:50%;background:#f59e0b}
#scCap[aria-pressed=true]:before{background:#22c55e;box-shadow:0 0 8px #22c55e}

#scDspBanner{margin:8px 0 6px;padding:8px 11px;border-radius:6px;border:1px solid rgba(245,158,11,.42);background:rgba(245,158,11,.1);display:flex;flex-direction:column;gap:6px;font-size:11.5px;line-height:1.35;color:#fde6c4}
#scDspBanner.on{border-color:rgba(34,197,94,.42);background:rgba(34,197,94,.1);color:#dcfce7;flex-direction:row;align-items:center;justify-content:space-between}
#scDspBtn{align-self:flex-start;min-height:28px;padding:0 11px;font:650 11.5px/1 var(--pio-mono);background:linear-gradient(180deg,#ff9a5c,#e85f2c);color:#1a0b05;border:0;box-shadow:none}
#scDspBanner.on #scDspBtn{background:rgba(255,255,255,.1);color:#e5e7eb;border:1px solid rgba(255,255,255,.22);align-self:center;flex:none}
#room[data-dsp=off] :is(#bands,#parameters),#trunk[data-dsp=off] .param{opacity:.45;transition:opacity .2s}
#scWrap,#embedWrap{margin:8px 0 6px;border-radius:6px;overflow:hidden;border:1px solid rgba(255,255,255,.14);background:#06080b}
#scFrame,#embedFrame,#spHost iframe{display:block;width:100%;height:112px;border:0;background:#06080b}
#spHost{width:100%;background:#06080b}
.liveDot{display:inline-block;width:6px;height:6px;border-radius:50%;background:#34d399;box-shadow:0 0 7px rgba(52,211,153,.85);margin-right:6px;vertical-align:1px}
.srcBadge{display:inline-block;font:700 9px/1 var(--pio-mono);padding:0;margin-right:6px;vertical-align:middle;text-transform:uppercase;letter-spacing:.05em}
.srcBadge.fm{color:#86d4f8}
.srcBadge.sc{color:#ffad85}
.srcBadge.sp{color:#86efac}
.srcBadge.ym{color:#fde68a}
.srcBadge.local{color:#cbd5e1}

#add{width:100%;height:38px;font:600 12.5px/1 var(--pio-mono);letter-spacing:.03em;border-color:rgba(255,255,255,.2)}
#notice,#mute{color:#ffba8e;font-size:11.5px;line-height:1.35;margin:6px 0 2px}
#list{list-style:none;padding:0;margin:5px 0 6px;max-height:16vh;overflow:auto;scrollbar-width:thin;border-top:1px solid rgba(255,255,255,.07)}
li{display:flex;border-bottom:1px solid rgba(255,255,255,.06)}
li button{border:0;background:none;box-shadow:none;text-align:left;border-radius:0}
li button:enabled:hover{background:rgba(255,255,255,.05)}
li button:first-child{flex:1;justify-content:flex-start;overflow-wrap:anywhere;min-width:0;padding:7px 8px;font-size:12.5px}
li button:first-child:before{content:attr(data-index);font:600 11px var(--pio-mono);margin-right:10px;color:#78818e;font-variant-numeric:tabular-nums}
li button:last-child{font-size:18px;color:#7e8794;padding:0 10px}
.active{background:rgba(255,141,74,.08)}
.active button:first-child,.active button:first-child:before{color:var(--pio-amber-hi)}
footer,#keys{font-size:10.5px;line-height:1.35;color:#89929e}
#keys{margin-top:6px;gap:6px;flex-wrap:wrap;color:#b2bac4}
#keys kbd:not(:first-child){margin-left:6px}
#keys kbd+kbd{margin-left:0!important}

/* Expanded Graphic EQ & Subwoofer Amplifier Rack (wide, zero vertical scroll) */
dialog.wide{width:min(1160px,96vw)}
.wide section{padding:0 18px 14px}
.wide header{margin:0 -18px 10px;padding:9px 24px}
.wide .layout{display:grid;grid-template-columns:1.1fr .9fr;gap:20px;margin-top:0}
.wide #glass{padding:9px 13px;margin:0 0 8px}
.wide #fmGrid{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.wide #list{max-height:clamp(68px,11vh,108px)}
.library{min-width:0}

#room{border-left:1px solid rgba(255,255,255,.1);box-shadow:inset 1px 0 0 rgba(0,0,0,.8);padding-left:20px;min-width:0}
#room h2{font:650 13.5px/1.2 var(--pio-mono);letter-spacing:.06em;text-transform:uppercase;color:#f3eee8;margin:0}
#room .row{display:flex;align-items:center;justify-content:space-between;gap:8px}
#room button{font:600 10.5px/1 var(--pio-mono);min-height:28px;gap:6px;padding:0 9px;border-radius:5px}
#room #compare{color:#dde3eb;min-width:116px}
#room #compare[aria-pressed=true]{color:var(--pio-amber-hi);border-color:rgba(255,141,74,.65);background:linear-gradient(180deg,#3b2217,#21120c)}

#profile{display:flex;gap:4px;align-items:center;margin:8px 0 6px;padding:3px;border-radius:6px;background:#07090c;border:1px solid rgba(255,255,255,.08)}
#profile button{flex:1;border:1px solid transparent;background:transparent;box-shadow:none;color:#99a2ae;min-height:26px;border-radius:4px}
#profile button[aria-pressed=true]{background:linear-gradient(180deg,#ece5dc,#d2cac0);color:#141210;border-color:rgba(255,255,255,.45);font-weight:700}
#profile button:disabled{opacity:.42}
#profile button[aria-pressed=false]:enabled:hover{background:rgba(255,255,255,.06);color:#f3f5f8}

#themes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;margin:0 0 8px}
#themes button{position:relative;min-height:29px;padding:0 5px 3px;font:650 10px/1 var(--pio-mono);letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-radius:5px;border:1px solid rgba(255,255,255,.11);border-bottom:2px solid #040507;background:linear-gradient(180deg,#22272e,#12151a);color:#b7c0cb}
#themes button:after{content:"";position:absolute;left:28%;right:28%;bottom:3px;height:2px;border-radius:99px;background:rgba(255,255,255,.08)}
#themes button:hover{border-color:rgba(255,141,74,.45);color:#ffe4cc}
#themes button[aria-pressed=true]{border-color:rgba(255,141,74,.68);background:linear-gradient(180deg,#371f16,#190f0c);color:var(--pio-amber-hi)}
#themes button[aria-pressed=true]:after{left:18%;right:18%;background:var(--pio-amber);box-shadow:0 0 8px rgba(255,141,74,.95)}

#room .cap{color:#8f98a6;font:700 10px/1.2 var(--pio-mono);letter-spacing:.12em;text-transform:uppercase}

/* Recessed Graphic Equalizer Fader Bay */
#bands{position:relative;display:flex;justify-content:space-around;gap:3px;padding:7px 6px 6px;margin:4px 0 8px;border-radius:6px;border:2px solid #050608;background:linear-gradient(180deg,#070a0e 0%,#0b0f14 50%,#06090c 100%);box-shadow:inset 0 2px 12px rgba(0,0,0,.92),0 1px 0 rgba(255,255,255,.1)}
#bands:before{content:"";position:absolute;left:14px;right:14px;top:50%;border-top:1px dashed rgba(255,168,108,.26);pointer-events:none}
#room label{margin:0;color:#dce2ea;font-size:11.5px}
#room output{font:600 11px/1.2 var(--pio-mono);font-variant-numeric:tabular-nums;color:var(--pio-amber-hi);text-align:right}
#bands label{display:flex;flex-direction:column;align-items:center;gap:4px;font:600 10px/1 var(--pio-mono);min-width:44px;color:#aeb6c2;position:relative;z-index:1}
#bands output{font-size:10px;color:var(--pio-amber)}
#bands input{writing-mode:vertical-lr;direction:rtl;height:clamp(60px,10vh,88px);width:22px;position:relative;margin:0;padding:0;accent-color:var(--pio-amber)}
#bands input::-webkit-slider-runnable-track{width:4px;height:100%;border-radius:2px;background:#192028;border:1px solid rgba(255,255,255,.08)}
#bands input::-webkit-slider-thumb{width:19px;height:11px;margin:0 -7.5px;border-radius:2px;background:linear-gradient(180deg,#f1f3f6 0%,#a7b0ba 42%,#282e35 50%,#9aa3ad 58%,#666e78 100%);border:1px solid #080a0d;box-shadow:0 2px 5px rgba(0,0,0,.92),inset 0 1px 0 rgba(255,255,255,.7)}
#bands input::-moz-range-track{width:4px;border-radius:2px;background:#192028}
#bands input::-moz-range-thumb{width:19px;height:11px;border-radius:2px;background:#d6dce4;border:1px solid #080a0d}

#room .param{display:grid;grid-template-columns:104px 1fr 82px;gap:9px;align-items:center;margin:5px 0}
#room .param input{width:100%;min-width:0;height:18px;margin:0;padding:0}
#room .param output{font-size:11px;color:#c9d0da}
#room #keep{margin-top:6px;background:linear-gradient(180deg,#ffad76,#e6602c);color:#1a0a04;border:1px solid rgba(255,220,188,.58);border-bottom:2px solid #752509;font:700 11.5px/1 var(--pio-mono);letter-spacing:.05em;text-transform:uppercase;width:100%;height:33px;border-radius:5px;box-shadow:0 3px 12px rgba(255,100,44,.22),inset 0 1px 0 rgba(255,255,255,.4)}
#room #keep:enabled:hover{background:linear-gradient(180deg,#ffba8a,#f26f39)}
#room #feedback{font-size:11px;line-height:1.3;margin-top:4px;color:#9ea7b4;min-height:14px}
#room #feedback.ok{color:var(--pio-amber-hi)}

/* Trunk Subwoofer Amplifier Module */
#trunk{padding:7px 11px 3px;margin:6px 0;background:linear-gradient(180deg,#12161b,#0a0d10);border:1px solid rgba(255,255,255,.1);border-radius:6px;box-shadow:inset 0 2px 6px rgba(0,0,0,.7)}
#trunk h3{margin:0 0 5px;display:flex;align-items:center;gap:7px;font:650 10.5px/1 var(--pio-mono);letter-spacing:.06em;text-transform:uppercase;color:#eef2f7}
#trunk svg{fill:none;width:16px;height:16px;stroke:var(--pio-amber);stroke-width:1.75}
#vibration{width:58px;height:7px;display:block;margin-left:auto;background:#1e242b;mask:repeating-linear-gradient(90deg,black 0 5px,transparent 5px 7px)}
#vibration i{display:block;height:100%;background:linear-gradient(90deg,var(--pio-amber),var(--pio-red));transform-origin:left;transform:scaleX(0)}
#trunk .param{display:grid;grid-template-columns:104px 1fr 48px;gap:8px;align-items:center;margin:4px 0;color:#d6dde6;font-size:11.5px}
#trunk input{width:100%;min-width:0;height:18px;margin:0;padding:0}
#trunk output{text-align:right;font:600 11px var(--pio-mono);color:var(--pio-amber-hi);font-variant-numeric:tabular-nums}
#trunk .param:has(input:disabled){opacity:.5}
#trunk .param input:disabled{opacity:.8}

@media(max-height:840px){.wide footer,.wide #keys{display:none}}
@media(max-height:660px){#room .param{margin:3px 0}#bands input{height:54px}#trunk{padding:6px 10px 2px;margin:5px 0}.fmGenre{display:none}}
@media(max-width:960px){.wide .layout{gap:14px}#room{padding-left:14px}#fmGrid{grid-template-columns:repeat(3,minmax(0,1fr))}#themes{grid-template-columns:repeat(2,minmax(0,1fr))}#room .param{grid-template-columns:92px 1fr 74px;gap:7px}#trunk .param{grid-template-columns:92px 1fr 44px}#gain{width:76px}}
@media(max-width:760px){.wide .layout{display:flex;flex-direction:column}#fmGrid,.wide #fmGrid{grid-template-columns:repeat(2,minmax(0,1fr))}#volKnob{width:38px;height:38px;flex-basis:38px}#room{border:0;box-shadow:none;padding:10px 0 0;border-top:1px solid rgba(255,255,255,.1)}.wide .library>:is(#list,footer,#keys,#add){display:none}header small{display:none}#gain{width:62px}}
/* Modal, Drawer & Tab Transitions */
@keyframes pioFadeIn{from{opacity:0}to{opacity:1}}
@keyframes pioOpenIn{from{opacity:0;transform:translate(-50%,8px) scale(.96)}to{opacity:1;transform:translate(-50%,0) scale(1)}}
@keyframes pioCardIn{from{opacity:0;transform:translateY(12px) scale(.965)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes pioRoomIn{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}
@keyframes pioTrunkIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}

#open.ui-anim{transition:opacity .18s cubic-bezier(.16,1,.3,1),transform .2s cubic-bezier(.16,1,.3,1)}
#open.ui-anim[data-ui=entering]{animation:pioOpenIn .2s cubic-bezier(.16,1,.3,1) both}
#open.ui-anim[data-ui=closing]{opacity:0;pointer-events:none;transform:translate(-50%,8px) scale(.96)}

dialog.ui-dialog{transition:opacity .2s cubic-bezier(.16,1,.3,1),transform .22s cubic-bezier(.16,1,.3,1)}
dialog.ui-dialog::backdrop{transition:opacity .2s cubic-bezier(.16,1,.3,1)}
dialog.ui-dialog[data-ui=entering]{animation:pioCardIn .22s cubic-bezier(.16,1,.3,1) both}
dialog.ui-dialog[data-ui=entering]::backdrop{animation:pioFadeIn .2s cubic-bezier(.16,1,.3,1) both}
dialog.ui-dialog[data-ui=closing]{opacity:0;pointer-events:none;transform:translateY(12px) scale(.965)}
dialog.ui-dialog[data-ui=closing]::backdrop{opacity:0}

#room.ui-anim,#trunk.ui-anim{transition:opacity .18s cubic-bezier(.16,1,.3,1),transform .2s cubic-bezier(.16,1,.3,1)}
#room.ui-anim[data-ui=entering]{animation:pioRoomIn .2s cubic-bezier(.16,1,.3,1) both}
#trunk.ui-anim[data-ui=entering]{animation:pioTrunkIn .2s cubic-bezier(.16,1,.3,1) both}
#room.ui-anim[data-ui=closing]{opacity:0;pointer-events:none;transform:translateX(12px)}
#trunk.ui-anim[data-ui=closing]{opacity:0;pointer-events:none;transform:translateY(6px)}

@keyframes pioTabEnter{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
.pio-tab-enter{animation:pioTabEnter .18s cubic-bezier(.16,1,.3,1) both}

@media(prefers-reduced-motion:reduce){button,#controls button,#srcTabs button,.fmCard,#volKnob i,#open.ui-anim,dialog.ui-dialog,dialog.ui-dialog::backdrop,#room.ui-anim,#trunk.ui-anim{transition:none!important;animation:none!important}.pio-tab-enter{animation:none!important}}
</style><button id="open" hidden><span>&#9835;</span> Pioneer <kbd>O</kbd></button>
<dialog aria-label="\u041C\u0430\u0433\u043D\u0438\u0442\u043E\u043B\u0430 Pioneer"><section>
<header><strong>Pioneer</strong><small>MVH-150UB</small><button id="sound" aria-expanded="false" aria-controls="room"><svg viewBox="0 0 24 24"><path d="M5 3v8m0 5v5M2 14h6m4-11v3m0 5v10M9 8h6m4-5v10m0 5v3m-3-5h6"/></svg>\u0417\u0432\u0443\u043A</button><button title="\u0417\u0430\u043A\u0440\u044B\u0442\u044C \xB7 Esc" id="close" aria-label="\u0417\u0430\u043A\u0440\u044B\u0442\u044C">\xD7</button></header><div class="layout"><div class="library">
<div id="glass"><div class="top"><span id="source"></span><span id="position"></span></div>
<div id="song"></div><div id="meter" aria-hidden="true"></div><div id="scWrap" hidden><iframe id="scFrame" title="SoundCloud player" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" scrolling="no" frameborder="no"></iframe></div><div id="embedWrap" hidden><div id="spHost" hidden></div><iframe id="embedFrame" title="Streaming player" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" scrolling="no" frameborder="no"></iframe></div><div class="top"><input id="seek" aria-label="\u041F\u0435\u0440\u0435\u043C\u043E\u0442\u043A\u0430" type="range" min="0" max="1000" value="0"><output id="clock"></output></div></div>
<div id="controls">
<div class="transport">
<button id="back" title="\u041F\u0440\u0435\u0434\u044B\u0434\u0443\u0449\u0438\u0439 \xB7 [" aria-label="\u041F\u0440\u0435\u0434\u044B\u0434\u0443\u0449\u0438\u0439"><svg viewBox="0 0 24 24"><path d="M5 5h2v14H5zM20 5L8 12l12 7z"/></svg></button>
<button id="toggle"></button>
<button id="next" title="\u0421\u043B\u0435\u0434\u0443\u044E\u0449\u0438\u0439 \xB7 ]" aria-label="\u0421\u043B\u0435\u0434\u0443\u044E\u0449\u0438\u0439"><svg viewBox="0 0 24 24"><path d="M17 5h2v14h-2zM4 5l12 7-12 7z"/></svg></button>
</div>
<div class="volDeck">
<div id="volKnob" role="presentation" aria-hidden="true" title="Громкость: колесо мыши или перетаскивание вверх/вниз"><i></i></div>
<label>\u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C <input id="gain" type="range" min="0" max="100" step="1"><output id="gainText"></output></label>
</div></div>
<div id="trunk" hidden>
<h3><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="1.5" width="18" height="21" rx="3"/><circle cx="12" cy="13" r="6.3"/><circle cx="12" cy="13" r="2.4"/><path d="M7 4.5h2m6 0h2"/></svg>\u0421\u0430\u0431\u0432\u0443\u0444\u0435\u0440 \u0432 \u0431\u0430\u0433\u0430\u0436\u043D\u0438\u043A\u0435<span id="vibration" title="\u0414\u0440\u0435\u0431\u0435\u0437\u0433 \u043E\u0431\u0448\u0438\u0432\u043A\u0438" aria-hidden="true"><i></i></span></h3>
</div><div id="mute" hidden>\u0417\u0432\u0443\u043A \u0438\u0433\u0440\u044B \u0432\u044B\u043A\u043B\u044E\u0447\u0435\u043D. \u041D\u0430\u0436\u043C\u0438 M \u043F\u043E\u0441\u043B\u0435 \u0437\u0430\u043A\u0440\u044B\u0442\u0438\u044F \u043F\u043B\u0435\u0435\u0440\u0430.</div>
<input id="files" type="file" accept="audio/*,.mp3,.flac,.wav,.ogg,.m4a,.opus" multiple hidden>
<div id="srcTabs" role="tablist" aria-label="Источники звука">
  <button type="button" role="tab" data-tab="radio" aria-selected="true">Радио FM</button>
  <button type="button" role="tab" data-tab="stream" aria-selected="false">Стриминг</button>
  <button type="button" role="tab" data-tab="files" aria-selected="false">Файлы</button>
</div>
<div id="paneRadio" class="srcPane"><div id="fmGrid"></div></div>
<div id="paneStream" class="srcPane" hidden>
  <div class="svcPills">
    <span class="svcPill sc">SoundCloud · плейлисты</span>
    <span class="svcPill sp">Spotify</span>
    <span class="svcPill ym">Яндекс Музыка</span>
    <span class="svcPill fm">MP3/AAC поток</span>
  </div>
  <div id="scRow"><input id="scUrl" type="url" autocomplete="off" spellcheck="false" placeholder="https://soundcloud.com/… · open.spotify.com/… · music.yandex.ru/…"><button id="scAdd" type="button">Добавить</button><button id="scCap" type="button" aria-pressed="false" hidden>Sub/EQ (tab)</button></div>
</div>
<div id="paneFiles" class="srcPane" hidden><button id="add">\uFF0B \u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u043C\u0443\u0437\u044B\u043A\u0443</button></div>
<div id="notice" role="status"></div>
<ol id="list"></ol><footer>\u041F\u0435\u0440\u0435\u0442\u0430\u0449\u0438 \u0444\u0430\u0439\u043B\u044B \u0432 \u0438\u0433\u0440\u0443 \u0438\u043B\u0438 \u0432\u044B\u0431\u0435\u0440\u0438 \u0438\u0445 \u043D\u0430 \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u0435. \u041A\u043E\u043F\u0438\u0438 \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u044E\u0442\u0441\u044F \u0432 \u043F\u0440\u043E\u0444\u0438\u043B\u0435 \u043C\u043E\u0434\u0430.</footer>
<div id="keys"><kbd>K</kbd> \u041F\u0430\u0443\u0437\u0430 <kbd>[</kbd><kbd>]</kbd> \u0422\u0440\u0435\u043A\u0438 <kbd>I</kbd> \u0423\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0439 \u0434\u043B\u044F \u043A\u0440\u0443\u043F\u043D\u043E\u0433\u043E \u043F\u043B\u0430\u043D\u0430</div>
</div><aside id="room" hidden>
<div class="row"><h2>\u0417\u0432\u0443\u043A \u0432 \u0441\u0430\u043B\u043E\u043D\u0435</h2><button id="compare" aria-pressed="false" title="\u0421\u0440\u0430\u0432\u043D\u0438\u0442\u044C \u0441 \u0438\u0441\u0445\u043E\u0434\u043D\u043E\u0439 \u0437\u0430\u043F\u0438\u0441\u044C\u044E">\u0411\u0435\u0437 \u043E\u0431\u0440\u0430\u0431\u043E\u0442\u043A\u0438</button></div>
<div id="scDspBanner" hidden><span id="scDspText"></span><button id="scDspBtn" type="button"></button></div>
<div id="profile"><button id="defaultCab">\u041C\u0435\u0441\u0442\u043E \u0432\u043E\u0434\u0438\u0442\u0435\u043B\u044F</button><button id="customCab">\u041C\u043E\u0439 \u043F\u0440\u0435\u0441\u0435\u0442</button></div>
<div id="themes" role="group" aria-label="Звуковые пресеты"></div>
<div class="row cap"><span>\u042D\u043A\u0432\u0430\u043B\u0430\u0439\u0437\u0435\u0440</span><span>\u0434\u0411</span></div>
<div id="bands"></div>
<div class="cap">\u0410\u043A\u0443\u0441\u0442\u0438\u043A\u0430 \u0441\u0430\u043B\u043E\u043D\u0430</div>
<div id="parameters"></div>
<button id="keep">\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u043A\u0430\u043A \u043C\u043E\u0439 \u043F\u0440\u0435\u0441\u0435\u0442</button>
<div id="feedback" aria-live="polite"></div>
</aside></div></section></dialog>`;
    const $ = (s) => shadow.querySelector(s), audio = new window.Audio(), dialog = $("dialog");
    audio.crossOrigin = "anonymous";
    const layout = document.createElement("style");
    layout.textContent = `
    :host{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    #open:active{transform:translateX(-50%) scale(.97)}
    @media(max-height:700px) {
      :host([data-panel]) #open {left:auto;right:16px;transform:none}
    }
    @media(max-width:840px) and (max-height:700px) {
      :host([data-panel]) #open {right:8px;font-size:0;gap:0;padding:0 10px}
      :host([data-panel]) #open kbd{display:none}
    }
    #controls,.top,#meter,#list,#bands,#gainText,#clock,#position,#vibration,kbd{direction:ltr}
    #song,li button:first-child{unicode-bidi:plaintext}
    #toggle,#back,#next,#close{flex:none}
    #source{unicode-bidi:plaintext;text-transform:none}
    #close:focus-visible,#add:focus-visible{outline:2px solid #ff966d;outline-offset:1px}
    header{direction:ltr}
    #controls label{min-width:0}
    #gain{min-width:48px}
    #trunk h3{direction:ltr;overflow-wrap:anywhere}
    #room .param>span,#trunk .param>span{overflow-wrap:anywhere}
    dialog{overflow:auto;overscroll-behavior:contain}
    #room:dir(rtl) .param input,#trunk:dir(rtl) input{direction:ltr}
    dialog[dir=rtl] #room{border-left:0;border-right:1px solid rgba(255,255,255,.1);box-shadow:inset -1px 0 0 rgba(0,0,0,.75);padding-left:0;padding-right:18px}
    dialog[dir=rtl] #room .cap{letter-spacing:normal}
    #keys{direction:ltr}
    #keys span{display:inline-flex;align-items:center;gap:6px;max-width:100%}
    #list{text-align:start}
    :host([data-touch]) #open,:host([data-touch]) #open:active{top:var(--edgeT,12px);left:var(--edgeL,12px);bottom:auto;right:auto;transform:none;height:44px;min-width:44px;gap:6px;padding:0 12px;background:linear-gradient(180deg,#23282e,#0f1216);border-color:rgba(255,255,255,.32)}
    :host([data-touch]) #open kbd,:host([data-touch]) #keys{display:none}
    :host([data-touch]) dialog{
      --margin-x:max(var(--edgeL,12px),var(--edgeR,12px));
      --margin-y:max(var(--edgeT,12px),var(--edgeB,12px));
      max-width:calc(100vw - 2 * var(--margin-x));max-height:calc(100dvh - 2 * var(--margin-y));
      touch-action:pan-y;-webkit-overflow-scrolling:touch;
    }
    :host([data-touch]) section{padding:0 14px 14px}
    :host([data-touch]) header{position:sticky;top:0;z-index:3;background:linear-gradient(180deg,#30363d 0%,#1c2026 52%,#14171c 100%);padding:8px 12px;margin:0 -14px 12px;min-height:54px}
    :host([data-touch]) button,:host([data-touch]) #sound,:host([data-touch]) #room button{min-height:42px;touch-action:pan-y}
    :host([data-touch]) #controls button{width:42px}
    :host([data-touch]) #seek,:host([data-touch]) #gain{height:28px}
    :host([data-touch]) input[type=range]{touch-action:none}
    :host([data-touch]) #room .param input,:host([data-touch]) #trunk .param input{height:26px}
    :host([data-touch]) #room .param,:host([data-touch]) #trunk .param{margin:4px 0}
    :host([data-touch]) #bands input{width:32px;height:92px}
    :host([data-touch]) #list{max-height:clamp(100px,28dvh,238px)}
    @media(max-width:760px){
      dialog[dir=rtl] #room{padding:0;border:0}
      .wide .library #add{display:inline-flex}
      #room .row h2{font-size:16px}
      #room #compare{min-width:0;max-width:48%}
      #room .param{grid-template-columns:29% 1fr 25%}
      #trunk .param{grid-template-columns:30% 1fr 18%}
      #bands label{min-width:0;font-size:11px}
      #bands{padding-inline:3px}
      #song{font-size:18px}
      #gain{width:82px}
    }
    @media(max-width:490px) {
      #controls{flex-wrap:wrap;justify-content:center;gap:8px}
      #controls label{margin:0;flex:0 0 100%}
      #controls #gain{flex:1}
      #glass{padding:10px 12px;margin:8px 0}
      #sound{padding-inline:8px}
      #close{padding:0;width:40px}
      #vibration{width:34px;flex-shrink:0}
      .top{font-size:11px;gap:4px;letter-spacing:0}
    }
    @media(max-width:375px) {
      :host([data-touch]) #open {font-size:0;gap:0}
      #sound svg{display:none}
      #bands label{font-size:10px}
    }
  `;
    shadow.append(layout);
    const t = pioneerCopy;
    const touch = document.documentElement.classList.contains("handheld");
    host.toggleAttribute("data-touch", touch);
    let currentLanguage = "", pauseButton;
    const unitDB = () => northLocale.langCode() === "ru" ? "\u0434\u0411" : "dB";
    function labels() {
      const code = northLocale.langCode(), ru = code === "ru";
      const key = (en, cyr) => ru ? en + " / " + cyr : en;
      const hint = (id, shortcut) => t(id) + (touch ? "" : " \xB7 " + shortcut);
      const set = (selector, text) => {
        const node = Array.from($(selector).childNodes).find((n) => n.nodeType === 3 && n.data.trim());
        if (node) node.data = text;
      };
      currentLanguage = code;
      dialog.dir = code === "ar" ? "rtl" : "ltr";
      dialog.setAttribute("aria-label", t("radio"));
      $("#open").title = hint("open", key("O", "\u0429"));
      $("#open").setAttribute("aria-label", $("#open").title);
      if (pauseButton) pauseButton.setAttribute("aria-label", t("radio"));
      for (const [id, title2, shortcut] of [["close", "close", "Esc"], ["back", "prev", key("[", "\u0425")], ["next", "next", key("]", "\u042A")]]) {
        const el = $("#" + id);
        el.title = hint(title2, shortcut);
        el.setAttribute("aria-label", t(title2));
      }
      $("#seek").setAttribute("aria-label", t("seek"));
      $("#vibration").title = t("rattle");
      $("#compare").title = t("compare");
      set("#sound", t("sound"));
      set("#controls label", t("volume"));
      set("#trunk h3", t("trunk"));
      $("#mute").textContent = t("mute");
      $("#add").textContent = "\uFF0B " + t("add");
      $("#scUrl").placeholder = t("scPlaceholder");
      $("#scUrl").setAttribute("aria-label", t("scPlaceholder"));
      $("#scAdd").textContent = "Добавить";
      $("#scAdd").title = t("scAdd");
      syncCapBtn();
      $("footer").textContent = (touch ? "" : t("drop") + " ") + t("storage");
      const keys = $("#keys");
      keys.replaceChildren();
      for (const [id, ...caps] of [["playPause", key("K", "\u041B")], ["tracks", key("[", "\u0425"), key("]", "\u042A")], ["zoom", key("I", "\u0428")]]) {
        const group = document.createElement("span");
        for (const cap of caps) {
          const kbd = document.createElement("kbd");
          kbd.textContent = cap;
          group.append(kbd);
        }
        group.append(t(id));
        keys.append(group);
      }
      $("#room h2").textContent = t("cabin");
      $("#defaultCab").textContent = t("driver");
      $("#customCab").textContent = t("mine");
      $("#room .row.cap span:first-child").textContent = t("eq");
      $("#room .row.cap span:last-child").textContent = unitDB();
      $("#room .cap:not(.row)").textContent = t("acoustics");
      $("#keep").textContent = t("save");
      for (const { id, range, name, help } of slots) {
        const hz = bands.find((x) => x[0] === id)?.[1];
        name.textContent = hz ? hz < 1e3 ? hz + (ru ? " \u0413\u0446" : " Hz") : northLocale.localNumber(hz / 1e3) + (ru ? " \u043A\u0413\u0446" : " kHz") : t(id);
        range.parentElement.title = ru ? help : name.textContent;
        range.setAttribute("aria-label", range.parentElement.title);
      }
      warn2("");
      applyTuning();
      rows();
    }
    function bindButtons() {
      if (touch) {
        const button = document.createElement("button");
        button.type = "button";
        button.id = "pioneerPause";
        button.setAttribute("aria-haspopup", "dialog");
        button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17V5l12-2v12m-12 2a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0m12-2a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0"/></svg><span>Pioneer</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
        button.onclick = show;
        pauseButton = button;
        document.getElementById("openAudio")?.after(button);
      }
      labels();
    }
    let list = [], idx = -1, url = "", dirty = () => {
    }, mode = () => "", busy = () => true, pauseGame = () => {
    }, focus = false;
    let muted = false, master = 0.8, ctx, lcd, oldFrame = "", seq = 0, broken = false, toggleMaster = () => {
    }, fullscreen = () => {
    };
    const read = (k, d) => {
      try {
        return localStorage.getItem("mvh." + k) ?? d;
      } catch {
        return d;
      }
    };
    const save = (k, v) => {
      try {
        localStorage.setItem("mvh." + k, v);
      } catch {
      }
    };
    const items = () => list[idx];
    const isSC = (item = items()) => item?.kind === "soundcloud";
    const isSpotify = (item = items()) => item?.kind === "spotify";
    const isYandex = (item = items()) => item?.kind === "yandex";
    const isRadio = (item = items()) => item?.kind === "radio";
    const isEmbed = (item = items()) => isSC(item) || isSpotify(item) || isYandex(item);
    let scWidget = null, scApiPromise = null, scReady = false, scPlaying = false, scPosMs = 0, scDurMs = 0, scLoadedUrl = "", scPendingPlay = false, scPlayTimer = 0;
    let scSoundCount = 1, scSoundIndex = 0, scTrackTitle = "", scAdvanceTimer = 0;
    let spController = null, spApiPromise = null, spPlaying = false, spPosMs = 0, spDurMs = 0, spLoadedUri = "";
    let embedLoadedUrl = "";
    let radioCorsFallbackTried = false;
    let tabStream = null, tabSource = null, tabCapturing = false, tabDeclined = false, tabPrompting = false, tabCapError = "";
    const playing = () => tabCapturing || (isSC() ? scPlaying : isSpotify() ? spPlaying : isYandex() ? false : (!audio.paused && !audio.ended));
    const pad = (x) => String(x).padStart(2, "0"), duration = (t2) => Number.isFinite(t2) ? Math.floor(t2 / 60) + ":" + pad(Math.floor(t2 % 60)) : "0:00";
    const warn2 = (t2) => {
      $("#notice").textContent = t2;
    };
    const factory = { bass: 2, low: 0.5, mid: 0.5, voice: 1, air: -1, body: 45, space: 32, rear: 24, pan: 0, warmth: 24, sub: 35, rattle: 24, threshold: 50 };
    const SOUND_PRESETS = [
      { id: "night-drift", label: "Ночной дрифт", values: { bass: 3.5, low: 1, mid: -0.5, voice: 1.5, air: 0, body: 56, space: 36, rear: 28, pan: 0, warmth: 38, sub: 48, rattle: 32, threshold: 46 } },
      { id: "tape-88", label: "Кассета '88", values: { bass: 2.5, low: 2.5, mid: 1, voice: -1, air: -4.5, body: 62, space: 22, rear: 42, pan: 0, warmth: 84, sub: 32, rattle: 18, threshold: 56 } },
      { id: "sub-club", label: "Саб-клуб", values: { bass: 6.5, low: 1.5, mid: -1.5, voice: 0.5, air: 2, body: 72, space: 40, rear: 36, pan: 0, warmth: 22, sub: 82, rattle: 68, threshold: 34 } },
      { id: "frost-hifi", label: "Морозный Hi-Fi", values: { bass: 1, low: -0.5, mid: 0.5, voice: 2, air: 4, body: 28, space: 48, rear: 18, pan: 0, warmth: 10, sub: 26, rattle: 8, threshold: 66 } }
    ];
    const bands = [["bass", 80, "lowshelf"], ["low", 250, "peaking"], ["mid", 1e3, "peaking"], ["voice", 3150, "peaking"], ["air", 1e4, "highshelf"]];
    function createCabin(ac, source) {
      const sampleRate = ac.sampleRate;
      const gain = (v = 1) => {
        const a = ac.createGain();
        a.gain.value = v;
        return a;
      };
      const filter = (type, hz, q = 0.85) => {
        const a = ac.createBiquadFilter();
        a.type = type;
        a.frequency.value = Math.min(hz, sampleRate * 0.46);
        a.Q.value = q;
        return a;
      };
      const delay = (ms) => {
        const a = ac.createDelay(0.05);
        a.delayTime.value = ms / 1e3;
        return a;
      };
      const wire = (...nodes) => {
        for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
        return nodes.at(-1);
      };
      const set = (param, v, instant = false) => {
        if (instant) param.value = v;
        else param.setTargetAtTime(v, ac.currentTime, 0.018);
      };
      const stereo = gain();
      stereo.channelCount = 2;
      stereo.channelCountMode = "explicit";
      const eq = bands.map(([, hz, type]) => filter(type, hz, 1.05));
      const box = filter("peaking", 116, 1.14);
      const equalized = wire(stereo, ...eq);
      // Parallel analog MOSFET / cassette tape warmth + dynamic high-freq roll-off
      const tapeDrive = ac.createWaveShaper();
      tapeDrive.oversample = "2x";
      const tapeBias = Math.tanh(0.11);
      tapeDrive.curve = Float32Array.from({ length: 4097 }, (_, i) => {
        const x = i / 2048 - 1;
        return Math.tanh(1.62 * x + 0.11) - tapeBias;
      });
      const warmDry = gain(1), warmWet = gain(0), warmBus = gain(1);
      const tapeRoll = filter("lowpass", 15300, -1);
      equalized.connect(warmDry);
      warmDry.connect(warmBus);
      wire(equalized, tapeDrive, warmWet, warmBus);
      const cabin = wire(warmBus, filter("highpass", 42, -1), box, tapeRoll);
      const sides = ac.createChannelSplitter(2), pair = ac.createChannelMerger(2);
      cabin.connect(sides);
      const front = [], rear = [];
      for (let i = 0; i < 2; i++) {
        const channel = gain();
        sides.connect(channel, i);
        const near = wire(channel, delay((i ? 1.32 : 0.87 + 0.24) / 0.343), gain());
        const back = wire(channel, filter("lowpass", 5500, -2), delay((i ? 1.76 : 1.43) / 0.343), gain());
        front.push(near);
        rear.push(back);
        for (const path of [near, back]) {
          path.connect(pair, 0, i);
          wire(path, filter("lowpass", 2450, -2), delay(0.41), gain(0.13)).connect(pair, 0, 1 - i);
        }
      }
      const impulse = ac.createBuffer(2, Math.ceil(sampleRate * 0.105), sampleRate);
      for (let i = 0; i < 2; i++) {
        const b = impulse.getChannelData(i);
        const taps = i ? [[2.6, 0.47], [4.8, -0.35], [7.1, 0.29], [11.3, 0.19], [16, -0.12]] : [[1.8, 0.46], [4.1, -0.38], [6.5, 0.27], [9.2, 0.22], [14.5, -0.13]];
        for (const [ms, v] of taps) b[Math.round(sampleRate * ms / 1e3)] = v;
        let seed = 2147 + i;
        for (let j = Math.ceil(sampleRate * 9e-3); j < b.length; j++) {
          seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
          b[j] += (seed / 2147483648 - 1) * 0.025 * Math.sqrt(48e3 / sampleRate) * Math.exp(-(j / sampleRate - 9e-3) * 62);
        }
      }
      const ir = ac.createConvolver();
      ir.normalize = false;
      ir.buffer = impulse;
      const reflection = wire(pair, filter("highpass", 155, -2), filter("lowpass", 5400, -3), ir, gain(0));
      const spatial = gain(), dry = gain(0), bus = gain(), split = ac.createChannelSplitter(2), join = ac.createChannelMerger(2);
      wire(pair, spatial, bus);
      reflection.connect(spatial);
      const mono = gain();
      mono.channelCount = 1;
      mono.channelCountMode = "explicit";
      const woofer = wire(
        equalized,
        mono,
        filter("highpass", 28, 0.7),
        filter("lowpass", 84, -3),
        filter("lowpass", 84, -3),
        delay(1.86 / 0.343),
        gain(0)
      );
      woofer.connect(spatial);
      // Psychoacoustic sub-harmonic bass exciter for crisp punch on small speakers & headphones
      const exciterDrive = ac.createWaveShaper();
      exciterDrive.oversample = "2x";
      exciterDrive.curve = Float32Array.from({ length: 2049 }, (_, i) => {
        const x = i / 1024 - 1;
        return Math.tanh(2.6 * x + 0.14 * x * Math.abs(x)) * 0.85;
      });
      const exciterGain = gain(0);
      wire(woofer, filter("highpass", 45, 0.7), exciterDrive, filter("bandpass", 115, 1.1), exciterGain, spatial);
      const contact = ac.createWaveShaper();
      contact.oversample = "2x";
      contact.curve = Float32Array.from({ length: 4097 }, (_, i) => {
        const x = i / 2048 - 1, d = Math.abs(x) - (x > 0 ? 0.19 : 0.24);
        if (d <= 0) return 0;
        const hit = 1 - Math.exp(-d * 36);
        return Math.sign(x) * hit * hit * (0.36 + 0.64 * Math.exp(-d * 11));
      });
      const sensitivity = gain(0), pressure = gain(0), trim = gain(0);
      const vibrations = wire(woofer, pressure, sensitivity, contact, filter("highpass", 204, -4), trim);
      const shelf = ac.createChannelMerger(2);
      for (let i = 0; i < 2; i++) {
        const side = wire(vibrations, delay(i ? 2.45 : 1.55));
        wire(side, filter("bandpass", i ? 324 : 261, 4.7), gain(0.8)).connect(shelf, 0, i);
        wire(side, filter("bandpass", i ? 673 : 557, 7.3), gain(0.59)).connect(shelf, 0, i);
        wire(side, filter("bandpass", i ? 1250 : 1090, 9), gain(0.34)).connect(shelf, 0, i);
      }
      const shake = ac.createAnalyser();
      shake.fftSize = 1024;
      vibrations.connect(shake);
      shelf.connect(spatial);
      const impactData = new Float32Array(shake.fftSize);
      let impact = 0;
      function impactLevel() {
        shake.getFloatTimeDomainData(impactData);
        let max = 0;
        for (let i = 0; i < impactData.length; i++) max = Math.max(max, Math.abs(impactData[i]));
        impact = Math.max(impact * 0.65, Math.min(1, max * 10));
        return impact;
      }
      wire(stereo, dry, bus);
      bus.connect(split);
      const balance = [gain(), gain()];
      balance.forEach((g, i) => {
        split.connect(g, i);
        g.connect(join, 0, i);
      });
      const limiter = ac.createDynamicsCompressor();
      limiter.threshold.value = -5;
      limiter.knee.value = 12;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.14;
      const ceiling = ac.createWaveShaper();
      ceiling.curve = Float32Array.from({ length: 8193 }, (_, i) => {
        const x = i / 2048 - 2, a = Math.abs(x);
        return a < 0.78 ? x : Math.sign(x) * (0.78 + 0.2 * Math.tanh((a - 0.78) / 0.2));
      });
      const output = gain(0), channels = ac.createChannelSplitter(2), dest = ac.createChannelMerger(2);
      wire(join, output, limiter, ceiling, channels);
      const probes = [ac.createAnalyser(), ac.createAnalyser()];
      for (let i = 0; i < 2; i++) {
        const a = probes[i];
        a.fftSize = 2048;
        channels.connect(a, i);
        a.connect(dest, 0, i);
      }
      dest.connect(ac.destination);
      source.connect(stereo);
      const samples = new Float32Array(2048);
      let envelope = 0, stamp = 0, peakHold = 0, holdUntil = 0;
      function level(now, active) {
        if (!active || ac.state !== "running") {
          envelope = peakHold = holdUntil = 0;
          stamp = now;
          return [0, 0];
        }
        let energy = 0, peak = 0;
        for (const a of probes) {
          a.getFloatTimeDomainData(samples);
          for (let i = 0; i < samples.length; i++) {
            const x = samples[i];
            energy += x * x;
            peak = Math.max(peak, Math.abs(x));
          }
        }
        const rms = Math.sqrt(energy / (2 * samples.length)), amp = 0.68 * rms + 0.32 * peak;
        const dt = Math.max(1e-3, Math.min(0.1, (now - stamp) / 1e3));
        stamp = now;
        const goal = amp < 5e-4 ? 0 : Math.min(1, Math.pow(amp / 0.37, 0.54));
        envelope += (goal - envelope) * (1 - Math.exp(-dt / (goal > envelope ? 0.017 : 0.098)));
        if (envelope > peakHold) {
          peakHold = envelope;
          holdUntil = now + 120;
        } else if (now > holdUntil) peakHold = Math.max(envelope, peakHold - dt * 1.35);
        return [Math.round(envelope * 28), Math.round(peakHold * 28)];
      }
      return {
        ac,
        level,
        impactLevel,
        volume(value, instant = false) {
          set(output.gain, value * 0.5, instant);
          set(pressure.gain, value, instant);
        },
        tune(p, bypass, instant = false) {
          eq.forEach((node, i) => set(node.gain, p[bands[i][0]], instant));
          const w = Math.max(0, Math.min(1, (p.warmth ?? 0) / 100));
          set(warmDry.gain, 1 - 0.66 * w, instant);
          set(warmWet.gain, 0.66 * w, instant);
          set(tapeRoll.frequency, Math.min(17500 - 8700 * w, sampleRate * 0.46), instant);
          set(box.gain, p.body * 0.055, instant);
          set(woofer.gain, -1.69 * p.sub / 100, instant);
          set(exciterGain.gain, (p.sub / 100) * (0.1 + 0.22 * w), instant);
          set(sensitivity.gain, 2.52 * Math.pow(6, (50 - p.threshold) / 100), instant);
          set(trim.gain, p.rattle * 0.0175, instant);
          const fade = p.rear * 0.01;
          for (let i = 0; i < 2; i++) {
            set(front[i].gain, (i ? 0.91 : 0.98) * Math.cos(fade * Math.PI / 2), instant);
            set(rear[i].gain, (i ? 0.87 : 0.94) * Math.sin(fade * Math.PI / 2) * (0.54 + 0.46 * fade), instant);
            const cut = Math.max(0, (i ? -p.pan : p.pan) / 100);
            set(balance[i].gain, bypass ? 1 : Math.cos(cut * Math.PI / 2), instant);
          }
          set(reflection.gain, p.space * 85e-4, instant);
          set(spatial.gain, bypass ? 0 : 0.977, instant);
          set(dry.gain, bypass ? 1 : 0, instant);
        }
      };
    }
    let engine = null, engineInput = null, mediaSource = null, settings = { ...factory }, unprocessed = false, volume = 0.36;
    function enableAudio() {
      if (!engine) {
        const ac = new window.AudioContext({ latencyHint: "interactive" });
        const input = ac.createGain();
        try {
          const graph = createCabin(ac, input);
          graph.tune(settings, unprocessed, true);
          graph.volume(muted ? 0 : volume, true);
          mediaSource = ac.createMediaElementSource(audio);
          mediaSource.connect(input);
          engine = graph;
          engineInput = input;
          audio.volume = 1;
          audio.muted = false;
        } catch (err) {
          ac.close();
          throw err;
        }
      }
      if (engine.ac.state === "suspended") engine.ac.resume().catch(() => warn2(t("resume")));
    }
    function syncCapBtn() {
      const btn = $("#scCap");
      const showSc = isEmbed() || tabCapturing;
      if (btn) {
        btn.hidden = !showSc;
        btn.setAttribute("aria-pressed", String(tabCapturing));
        btn.textContent = t(tabCapturing ? "scCapStop" : "scCapBtn");
      }
      const banner = $("#scDspBanner");
      const bannerText = $("#scDspText");
      const bannerBtn = $("#scDspBtn");
      const room = $("#room");
      const trunk = $("#trunk");
      if (room) room.dataset.dsp = showSc ? (tabCapturing ? "on" : "off") : "local";
      if (trunk) trunk.dataset.dsp = showSc ? (tabCapturing ? "on" : "off") : "local";
      if (banner && bannerText && bannerBtn) {
        banner.hidden = !showSc;
        banner.classList.toggle("on", tabCapturing);
        if (tabCapturing) {
          bannerText.textContent = t("scDspActive");
          bannerBtn.textContent = t("scCapStop");
        } else if (!navigator.mediaDevices?.getDisplayMedia) {
          bannerText.textContent = t("scCapUnsupported");
          bannerBtn.hidden = true;
        } else if (tabCapError) {
          bannerText.textContent = t("scDspDenied", tabCapError);
          bannerBtn.hidden = false;
          bannerBtn.textContent = t("scCapBtn");
        } else {
          bannerText.textContent = t("scDspWait");
          bannerBtn.hidden = false;
          bannerBtn.textContent = t("scCapBtn");
        }
        if (tabCapturing) bannerBtn.hidden = false;
      }
    }
    function stopTabCapture(silent = false) {
      if (tabSource) {
        try { tabSource.disconnect(); } catch {}
        tabSource = null;
      }
      if (tabStream) {
        for (const tr of tabStream.getTracks()) {
          try { tr.onended = null; tr.stop(); } catch {}
        }
        tabStream = null;
      }
      tabCapturing = false;
      syncCapBtn();
      if (scWidget && scReady) {
        try { scWidget.setVolume(muted ? 0 : Math.round(volume * 100)); } catch {}
      }
      if (!silent) {
        warn2(isEmbed() ? t("scNote") : "");
        status();
      }
      wakeLevel();
    }
    async function toggleTabCapture(auto = false) {
      if (tabCapturing && !auto) {
        stopTabCapture();
        return;
      }
      if (tabCapturing || tabPrompting) return;
      if (auto && tabDeclined) return;
      if (!navigator.mediaDevices?.getDisplayMedia) {
        tabCapError = "no getDisplayMedia";
        syncCapBtn();
        if (!auto) warn2(t("scCapUnsupported"));
        return;
      }
      tabPrompting = true;
      tabCapError = "";
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          preferCurrentTab: true,
          video: true,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            suppressLocalAudioPlayback: true
          }
        });
      } catch (err) {
        const name = err?.name || "Error";
        if (name === "TypeError" || name === "NotSupportedError" || name === "OverconstrainedError") {
          try {
            stream = await navigator.mediaDevices.getDisplayMedia({
              video: true,
              audio: {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false
              }
            });
          } catch (err2) {
            tabPrompting = false;
            tabCapError = err2?.name || name;
            tabDeclined = true;
            syncCapBtn();
            warn2(t("scDspDenied", tabCapError));
            return;
          }
        } else {
          tabPrompting = false;
          tabCapError = name;
          tabDeclined = true;
          syncCapBtn();
          warn2(t("scDspDenied", tabCapError));
          return;
        }
      }
      tabPrompting = false;
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) {
        for (const tr of stream.getTracks()) try { tr.stop(); } catch {}
        tabCapError = "no audio track";
        tabDeclined = true;
        syncCapBtn();
        warn2(t("scCapNoAudio"));
        return;
      }
      try {
        enableAudio();
        if (engine.ac.state === "suspended") await engine.ac.resume().catch(() => {});
        const audioOnly = new MediaStream(audioTracks);
        tabStream = stream;
        tabSource = engine.ac.createMediaStreamSource(audioOnly);
        tabSource.connect(engineInput);
        tabCapturing = true;
        tabDeclined = false;
        tabCapError = "";
        audioTracks[0].onended = () => stopTabCapture();
        // Keep SC widget at full output so Pioneer's cabin DSP + master volume drive it cleanly
        if (scWidget && scReady) {
          try { scWidget.setVolume(100); } catch {}
        }
        // Automatically open the Sound & Trunk Subwoofer panel so sliders + rattle meter are visible
        if (!isPanelOpen($("#room"))) $("#sound").click();
        warn2(t("scCapOn"));
        syncCapBtn();
        status();
        wakeLevel();
      } catch (err) {
        console.error("Tab capture DSP", err);
        for (const tr of stream.getTracks()) try { tr.stop(); } catch {}
        tabCapError = err?.name || "AudioContext";
        stopTabCapture(true);
        syncCapBtn();
        warn2(t("fallback"));
      }
    }
    function maybeAutoCapture() {
      if (!tabCapturing && !tabDeclined && !tabPrompting && navigator.mediaDevices?.getDisplayMedia) {
        toggleTabCapture(true);
      }
    }
    const bar = { value: 0 }, crest = { value: 0 };
    let timer = 0;
    function refreshLevel() {
      timer = 0;
      const [n, h] = engine ? engine.level(performance.now(), playing() && !muted && volume > 0) : [0, 0];
      if (dialog.open && !$("#trunk").hidden) {
        const shake = engine && playing() && !muted && !unprocessed && volume > 0 && settings.sub && settings.rattle ? engine.impactLevel() : 0;
        $("#vibration i").style.transform = "scaleX(" + shake.toFixed(2) + ")";
      }
      if (n !== bar.value || h !== crest.value) {
        bar.value = n;
        crest.value = h;
        if (mode() === "run") dirty();
        if (dialog.open) showLevel(n, h);
      }
      if (playing() && (!document.hidden || tabCapturing)) timer = setTimeout(refreshLevel, 33);
    }
    function wakeLevel() {
      clearTimeout(timer);
      refreshLevel();
    }
    audio.addEventListener("playing", wakeLevel);
    audio.addEventListener("pause", wakeLevel);
    document.addEventListener("visibilitychange", wakeLevel);
    function linkLevel(material) {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uVUMain = bar;
        shader.uniforms.uVUHold = crest;
        const marker = "#include <emissivemap_fragment>";
        shader.fragmentShader = "uniform float uVUMain;\nuniform float uVUHold;\n" + shader.fragmentShader.replace(marker, marker + "\nvec2 mvh=vec2(vEmissiveMapUv.x*1344.,(1.-vEmissiveMapUv.y)*320.);\nfloat strip=mvh.x-180.+.14*(mvh.y-202.);\nif(mvh.y>28. && mvh.y<81. && strip>=-2. && strip<448.){\nfloat segment=floor((strip+2.)/16.)+1.;\nif(segment>uVUMain && abs(segment-uVUHold)>.4)totalEmissiveRadiance=max(totalEmissiveRadiance*.044,vec3(.0036,.005,.0075));\n}\n");
      };
      material.customProgramCacheKey = () => "mvh-level-v1";
    }
    const lights = Array.from({ length: 28 }, () => $("#meter").appendChild(document.createElement("i")));
    function showLevel(n, h) {
      for (let i = 0; i < lights.length; i++) {
        const c = i < n ? "lit" : i + 1 === h ? "hold" : "";
        if (lights[i].className !== c) lights[i].className = c;
      }
    }
    const slots = [], presetKey = "mvh.sound.driver.v1";
    let saved = null;
    function slider(id, title2, lower, upper, step2, format, vertical, help) {
      const row = document.createElement("label"), name = document.createElement("span"), range = document.createElement("input"), out = document.createElement("output");
      row.className = vertical ? "band" : "param";
      row.title = help;
      name.textContent = title2;
      Object.assign(range, { id: "tune-" + id, type: "range", min: lower, max: upper, step: step2 });
      range.setAttribute("aria-label", help);
      if (vertical) range.setAttribute("aria-orientation", "vertical");
      row.append(...vertical ? [out, range, name] : [name, range, out]);
      $(vertical ? "#bands" : ["sub", "rattle", "threshold"].includes(id) ? "#trunk" : "#parameters").append(row);
      slots.push({ id, range, out, format, lower, upper, name, help });
      range.oninput = () => {
        settings[id] = Number(range.value);
        unprocessed = false;
        applyTuning();
      };
      range.ondblclick = () => {
        settings[id] = vertical ? 0 : factory[id];
        unprocessed = false;
        applyTuning();
      };
    }
    const tones = ["\u0413\u043B\u0443\u0431\u043E\u043A\u0438\u0439 \u0431\u0430\u0441", "\u0422\u0435\u043F\u043B\u043E\u0442\u0430 \u0438 \u043D\u0438\u0436\u043D\u044F\u044F \u0441\u0435\u0440\u0435\u0434\u0438\u043D\u0430", "\u0421\u0435\u0440\u0435\u0434\u0438\u043D\u0430", "\u0420\u0430\u0437\u0431\u043E\u0440\u0447\u0438\u0432\u043E\u0441\u0442\u044C \u0432\u043E\u043A\u0430\u043B\u0430", "\u0412\u0435\u0440\u0445\u043D\u0438\u0435 \u0447\u0430\u0441\u0442\u043E\u0442\u044B"];
    bands.forEach(([id, hz], i) => {
      const label = hz < 1e3 ? hz + " \u0413\u0446" : (hz / 1e3).toLocaleString("ru-RU") + " \u043A\u0413\u0446";
      slider(id, label, -9, 9, 0.5, (n) => (n > 0 ? "+" : "") + northLocale.localNumber(n), true, label + " \xB7 " + tones[i]);
    });
    slider("body", "\u0420\u0435\u0437\u043E\u043D\u0430\u043D\u0441", 0, 100, 1, (x) => x + "%", false, "\u0423\u0441\u0438\u043B\u0435\u043D\u0438\u0435 \u043D\u0438\u0437\u043A\u0438\u0445 \u0447\u0430\u0441\u0442\u043E\u0442 \u0432 \u0441\u0430\u043B\u043E\u043D\u0435");
    slider("space", "\u041E\u0442\u0440\u0430\u0436\u0435\u043D\u0438\u044F", 0, 100, 1, (x) => x + "%", false, "\u041A\u043E\u0440\u043E\u0442\u043A\u0438\u0435 \u043E\u0442\u0440\u0430\u0436\u0435\u043D\u0438\u044F \u043E\u0442 \u0441\u0442\u0451\u043A\u043E\u043B, \u0434\u0432\u0435\u0440\u0435\u0439 \u0438 \u043A\u0440\u044B\u0448\u0438");
    slider("rear", "\u041F\u0435\u0440\u0435\u0434 / \u0437\u0430\u0434", 0, 100, 1, (x) => 100 - x + " / " + x, false, "\u0421\u043B\u0435\u0432\u0430 \u043F\u0435\u0440\u0435\u0434\u043D\u0438\u0435 \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0438, \u0441\u043F\u0440\u0430\u0432\u0430 \u0437\u0430\u0434\u043D\u0438\u0435");
    slider("pan", "\u0411\u0430\u043B\u0430\u043D\u0441", -100, 100, 1, (x) => x ? t(x < 0 ? "left" : "right") + " " + Math.abs(x) : t("center"), false, "\u0411\u0430\u043B\u0430\u043D\u0441 \u043C\u0435\u0436\u0434\u0443 \u043B\u0435\u0432\u043E\u0439 \u0438 \u043F\u0440\u0430\u0432\u043E\u0439 \u0441\u0442\u043E\u0440\u043E\u043D\u043E\u0439");
    slider("warmth", "Аналог / Лента", 0, 100, 1, (x) => x ? x + "%" : t("off"), false, "Тёплое насыщение MOSFET / кассеты и мягкий срез верхов");
    const themeBtns = SOUND_PRESETS.map((preset) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = preset.label;
      btn.setAttribute("aria-pressed", "false");
      btn.onclick = () => {
        settings = { ...factory, ...preset.values };
        unprocessed = false;
        applyTuning();
      };
      $("#themes").append(btn);
      return { preset, btn };
    });
    slider("sub", "\u041C\u043E\u0449\u043D\u043E\u0441\u0442\u044C", 0, 100, 1, (x) => x ? x + "%" : t("off"), false, "\u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C \u0441\u0430\u0431\u0432\u0443\u0444\u0435\u0440\u0430 \u0432 \u0431\u0430\u0433\u0430\u0436\u043D\u0438\u043A\u0435. \u041D\u043E\u043B\u044C \u043E\u0442\u043A\u043B\u044E\u0447\u0430\u0435\u0442 \u0438 \u0434\u0440\u0435\u0431\u0435\u0437\u0433.");
    slider("rattle", "\u0414\u0440\u0435\u0431\u0435\u0437\u0433", 0, 100, 1, (x) => x ? x + "%" : t("off"), false, "\u0414\u0440\u0435\u0431\u0435\u0437\u0433 \u043E\u0431\u0448\u0438\u0432\u043A\u0438 \u0438 \u0437\u0430\u0434\u043D\u0435\u0439 \u043F\u043E\u043B\u043A\u0438 \u043D\u0430 \u0441\u0438\u043B\u044C\u043D\u044B\u0445 \u0431\u0430\u0441\u0430\u0445");
    slider("threshold", "\u041F\u043E\u0440\u043E\u0433", 0, 100, 1, (x) => x + "%", false, "\u0427\u0435\u043C \u0432\u044B\u0448\u0435 \u043F\u043E\u0440\u043E\u0433, \u0442\u0435\u043C \u0441\u0438\u043B\u044C\u043D\u0435\u0435 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0431\u0430\u0441 \u0434\u043B\u044F \u0434\u0440\u0435\u0431\u0435\u0437\u0433\u0430");
    const same = (p) => p && slots.every(({ id }) => p[id] === settings[id]);
    function applyTuning(message = "") {
      for (const { id, range, out, format } of slots) {
        range.value = settings[id];
        out.textContent = format(settings[id]);
        range.setAttribute("aria-valuetext", out.textContent + (range.parentElement.className === "band" ? " " + unitDB() : ""));
      }
      $("#tune-rattle").disabled = settings.sub === 0;
      $("#tune-threshold").disabled = !settings.sub || !settings.rattle;
      if (!settings.sub || !settings.rattle || unprocessed) $("#vibration i").style.transform = "scaleX(0)";
      engine?.tune(settings, unprocessed);
      const mine = !!same(saved), base = Boolean(same(factory));
      $("#defaultCab").setAttribute("aria-pressed", String(base && !mine && !unprocessed));
      for (const { preset, btn } of themeBtns) btn.setAttribute("aria-pressed", String(!unprocessed && !!same(preset.values)));
      $("#customCab").disabled = !saved;
      $("#customCab").setAttribute("aria-pressed", String(mine && !unprocessed));
      $("#compare").setAttribute("aria-pressed", String(unprocessed));
      $("#compare").textContent = t(unprocessed ? "restore" : "compare");
      $("#keep").disabled = unprocessed;
      const hint = $("#feedback");
      hint.classList.toggle("ok", mine && !unprocessed);
      hint.textContent = message || t(unprocessed ? "original" : mine ? "active" : !saved && base ? "live" : "keep");
    }
    try {
      const candidate = JSON.parse(localStorage.getItem(presetKey));
      if (candidate) for (const id of ["warmth", "sub", "rattle", "threshold"]) candidate[id] ??= factory[id];
      if (candidate && slots.every(({ id, lower, upper }) => Number.isFinite(candidate[id]) && candidate[id] >= lower && candidate[id] <= upper)) {
        saved = { ...candidate };
        settings = { ...saved };
      }
    } catch {
    }
    $("#defaultCab").onclick = () => {
      settings = { ...factory };
      unprocessed = false;
      applyTuning();
    };
    $("#customCab").onclick = () => {
      if (saved) {
        settings = { ...saved };
        unprocessed = false;
        applyTuning();
      }
    };
    $("#compare").onclick = () => {
      unprocessed = !unprocessed;
      applyTuning();
    };
    $("#keep").onclick = () => {
      try {
        const data = JSON.stringify(settings);
        localStorage.setItem(presetKey, data);
        if (localStorage.getItem(presetKey) !== data) throw Error("Preset storage failed");
        saved = { ...settings };
        applyTuning(t("saved"));
      } catch {
        applyTuning(t("temporary"));
      }
    };
    $("#sound").onclick = () => {
      const expand = !isPanelOpen($("#room"));
      if (expand) {
        dialog.classList.add("wide");
        setPanelVisible($("#trunk"), true, { duration: 180 });
        setPanelVisible($("#room"), true, { duration: 200 });
      } else {
        setPanelVisible($("#trunk"), false, { duration: 160 });
        setPanelVisible($("#room"), false, {
          duration: 180,
          onHidden: () => dialog.classList.remove("wide")
        });
      }
      $("#sound").setAttribute("aria-expanded", String(expand));
      dialog.scrollTop = 0;
      if (!expand && unprocessed) {
        unprocessed = false;
        applyTuning();
      }
    };
    dialog.addEventListener("close", () => {
      if (unprocessed) {
        unprocessed = false;
        applyTuning();
      }
    });
    applyTuning();
    const volKnob = $("#volKnob");
    function syncKnob() {
      const v = Math.max(0, Math.min(100, Number($("#gain").value) || 0));
      volKnob.style.setProperty("--vol-deg", (v / 100 * 270).toFixed(1) + "deg");
      volKnob.style.setProperty("--knob-rot", (-135 + v / 100 * 270).toFixed(1) + "deg");
    }
    $("#gain").value = read("volume", "45");
    syncKnob();
    function mix(m, v) {
      const prev = muted ? 0 : volume;
      muted = !!m;
      master = Math.max(0, Math.min(1, Number(v || 0) / 100));
      volume = master * Number($("#gain").value) / 100;
      if (engine) {
        if (prev !== (muted ? 0 : volume)) engine.volume(muted ? 0 : volume);
      } else {
        audio.muted = muted;
        audio.volume = volume;
      }
      if (scWidget && scReady) {
        try { scWidget.setVolume(tabCapturing ? 100 : (muted ? 0 : Math.round(volume * 100))); } catch {}
      }
      const pct = $("#gain").value + "%";
      if ($("#gainText").textContent !== pct) $("#gainText").textContent = pct;
      syncKnob();
      if ($("#mute").hidden !== (!muted && master !== 0)) $("#mute").hidden = !muted && master !== 0;
    }
    $("#gain").oninput = () => {
      save("volume", $("#gain").value);
      mix(muted, master * 100);
    };
    {
      let dragY = 0, dragV = 0;
      volKnob.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        volKnob.setPointerCapture(e.pointerId);
        dragY = e.clientY;
        dragV = Number($("#gain").value) || 0;
      });
      volKnob.addEventListener("pointermove", (e) => {
        if (!volKnob.hasPointerCapture(e.pointerId)) return;
        const next = Math.max(0, Math.min(100, Math.round(dragV + (dragY - e.clientY) * 0.7)));
        if (String(next) !== $("#gain").value) {
          $("#gain").value = String(next);
          $("#gain").oninput();
        }
      });
      volKnob.addEventListener("wheel", (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 3 : -3;
        const next = Math.max(0, Math.min(100, (Number($("#gain").value) || 0) + delta));
        $("#gain").value = String(next);
        $("#gain").oninput();
      }, { passive: false });
    }
    const db = new Promise((resolve) => {
      try {
        const req = indexedDB.open("PioneerLocal", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("tracks", { keyPath: "id" });
        req.onsuccess = () => resolve(req.result);
        req.onerror = req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    async function storage(op, value) {
      const base = await db;
      if (!base) throw Error("Storage unavailable");
      return new Promise((ok, no) => {
        const tx = base.transaction("tracks", op === "getAll" ? "readonly" : "readwrite");
        const table = tx.objectStore("tracks"), req = op === "getAll" ? table.getAll() : table[op](value);
        tx.oncomplete = () => ok(req.result);
        tx.onabort = tx.onerror = () => no(tx.error);
      });
    }
    async function title(file) {
      const fallback = file.name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim() || file.name;
      if (!/\.mp3$/i.test(file.name)) return fallback;
      try {
        const b = new Uint8Array(await file.slice(0, 524288).arrayBuffer()), n = (at, count = 4, sync = false) => {
          let x = 0;
          for (let i = 0; i < count; i++) x = x * (sync ? 128 : 256) + b[at + i];
          return x;
        };
        if (n(0, 3) !== 4801587 || ![3, 4].includes(b[3])) return fallback;
        let p = 10, limit = Math.min(n(6, 4, true) + 10, b.length), fields = {};
        if (b[5] & 64) p += n(p, 4, b[3] === 4) + (b[3] === 3 ? 4 : 0);
        while (p + 10 <= limit && b[p]) {
          const id = String.fromCharCode(...b.slice(p, p + 4)), len = n(p + 4, 4, b[3] === 4);
          p += 10;
          if (!len || p + len > limit) break;
          if ((id === "TIT2" || id === "TPE1") && len < 8192) {
            const codec = ["windows-1252", b[p + 1] === 254 ? "utf-16be" : "utf-16le", "utf-16be", "utf-8"][b[p]];
            fields[id] = new TextDecoder(codec).decode(b.slice(p + 1, p + len)).split("\0")[0].trim();
          }
          p += len;
        }
        return fields.TIT2 ? [fields.TPE1, fields.TIT2].filter(Boolean).join(" \u2014 ").slice(0, 250) : fallback;
      } catch {
        return fallback;
      }
    }
    function loadSCWidgetAPI() {
      if (window.SC?.Widget) return Promise.resolve(window.SC.Widget);
      if (scApiPromise) return scApiPromise;
      scApiPromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://w.soundcloud.com/player/api.js";
        s.async = true;
        const timerId = setTimeout(() => reject(new Error("SC timeout")), 10000);
        s.onload = () => {
          clearTimeout(timerId);
          if (window.SC?.Widget) resolve(window.SC.Widget);
          else reject(new Error("SC Widget unavailable"));
        };
        s.onerror = () => {
          clearTimeout(timerId);
          scApiPromise = null;
          reject(new Error("SC load failed"));
        };
        document.head.append(s);
      });
      return scApiPromise;
    }
    function buildSCEmbedSrc(trackUrl, autoPlay = false) {
      const params = new URLSearchParams({
        url: trackUrl,
        color: "#fc6948",
        auto_play: autoPlay ? "true" : "false",
        hide_related: "true",
        show_comments: "false",
        show_user: "true",
        show_reposts: "false",
        show_teaser: "false",
        visual: "false"
      });
      return "https://w.soundcloud.com/player/?" + params.toString();
    }
    function updateSCFrameHeight() {
      const frame = $("#scFrame");
      const cur = items();
      const playlist = scSoundCount > 1 || !!(cur && /\/sets\/|\/playlists\//i.test(cur.url || ""));
      if (frame) frame.style.height = playlist ? "152px" : "108px";
    }
    function bindSCWidget(Widget) {
      if (scWidget) return scWidget;
      const frame = $("#scFrame");
      const w = Widget(frame);
      scWidget = w;
      const syncSCSoundInfo = () => {
        w.getSounds((arr) => {
          scSoundCount = Array.isArray(arr) && arr.length ? arr.length : 1;
          updateSCFrameHeight();
          status();
        });
        w.getCurrentSoundIndex((i) => {
          const ni = Number(i);
          if (Number.isFinite(ni) && ni >= 0) scSoundIndex = ni;
          status();
        });
        w.getCurrentSound((sound) => {
          const cur = items();
          if (isSC(cur) && sound?.title) {
            const label = sound.user?.username && !sound.title.includes(sound.user.username)
              ? sound.user.username + " \u2014 " + sound.title
              : sound.title;
            scTrackTitle = label;
            if (scSoundCount <= 1 && cur.name !== label) {
              cur.name = label;
              storage("put", cur).catch(() => {});
              rows();
            } else {
              status();
            }
          }
        });
      };
      w.bind(Widget.Events.READY, () => {
        scReady = true;
        try { w.setVolume(tabCapturing ? 100 : (muted ? 0 : Math.round(volume * 100))); } catch {}
        w.getDuration((d) => { scDurMs = Number(d) || 0; progress(); });
        syncSCSoundInfo();
        if (scPendingPlay) {
          scPendingPlay = false;
          try { w.play(); } catch {}
          clearTimeout(scPlayTimer);
          scPlayTimer = setTimeout(() => {
            if (!scPlaying && isSC() && !broken && !tabCapturing) warn2(t("scTapPlay"));
          }, 1400);
        }
      });
      w.bind(Widget.Events.PLAY, () => {
        clearTimeout(scPlayTimer);
        clearTimeout(scAdvanceTimer);
        scPlaying = true;
        scPendingPlay = false;
        broken = false;
        window.pioneer.stopEntry?.();
        if (!tabCapturing) warn2(t("scNote"));
        w.getDuration((d) => { if (d) scDurMs = Number(d); });
        syncSCSoundInfo();
        status();
        wakeLevel();
      });
      w.bind(Widget.Events.PAUSE, () => { scPlaying = false; status(); });
      w.bind(Widget.Events.FINISH, () => {
        scPlaying = false;
        clearTimeout(scAdvanceTimer);
        w.getSounds((arr) => {
          const count = Array.isArray(arr) && arr.length ? arr.length : scSoundCount;
          scSoundCount = count;
          w.getCurrentSoundIndex((ci) => {
            const curIdx = Number.isFinite(Number(ci)) ? Number(ci) : scSoundIndex;
            scSoundIndex = curIdx;
            if (count > 1 && curIdx < count - 1) {
              scAdvanceTimer = setTimeout(() => {
                if (isSC() && !scPlaying && scWidget && scReady) {
                  try { scWidget.skip(curIdx + 1); scWidget.play(); } catch {}
                }
              }, 700);
            } else if (count > 1 && list.length <= 1) {
              try { scWidget.skip(0); scWidget.play(); } catch {}
            } else {
              step(1);
            }
          });
        });
      });
      w.bind(Widget.Events.PLAY_PROGRESS, (ev) => {
        scPosMs = Number(ev?.currentPosition) || 0;
        if (ev?.relativePosition > 0 && scDurMs <= 0) scDurMs = scPosMs / ev.relativePosition;
        progress();
      });
      w.bind(Widget.Events.ERROR, () => {
        clearTimeout(scPlayTimer);
        clearTimeout(scAdvanceTimer);
        scPlaying = false;
        fail();
      });
      return w;
    }
    function loadSpotifyAPI() {
      if (window.SpotifyIframeApi) return Promise.resolve(window.SpotifyIframeApi);
      if (spApiPromise) return spApiPromise;
      spApiPromise = new Promise((resolve, reject) => {
        const timerId = setTimeout(() => reject(new Error("Spotify timeout")), 10000);
        window.onSpotifyIframeApiReady = (IFrameAPI) => {
          clearTimeout(timerId);
          window.SpotifyIframeApi = IFrameAPI;
          resolve(IFrameAPI);
        };
        const s = document.createElement("script");
        s.src = "https://open.spotify.com/embed/iframe-api/v1";
        s.async = true;
        s.onerror = () => {
          clearTimeout(timerId);
          spApiPromise = null;
          reject(new Error("Spotify API failed"));
        };
        document.head.append(s);
      });
      return spApiPromise;
    }
    function mountEmbedTrack(cur, go) {
      const wrap = $("#embedWrap");
      const frame = $("#embedFrame");
      const spHost = $("#spHost");
      wrap.hidden = false;
      frame.style.height = (cur.height || 160) + "px";
      spPlaying = false;
      spPosMs = 0;
      spDurMs = 0;
      if (isSpotify(cur)) {
        frame.hidden = true;
        spHost.hidden = false;
        if (spController && cur.spotifyUri) {
          if (spLoadedUri !== cur.spotifyUri) {
            spLoadedUri = cur.spotifyUri;
            try { spController.loadUri(cur.spotifyUri); } catch {}
          }
          if (go) { try { spController.play(); } catch {} }
        } else {
          if (embedLoadedUrl !== cur.embedUrl) {
            spHost.replaceChildren();
            const fallback = document.createElement("iframe");
            fallback.title = "Spotify player";
            fallback.allow = "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture";
            fallback.referrerPolicy = "strict-origin-when-cross-origin";
            fallback.scrolling = "no";
            fallback.frameBorder = "0";
            fallback.style.width = "100%";
            fallback.style.height = (cur.height || 160) + "px";
            fallback.style.display = "block";
            fallback.src = cur.embedUrl;
            spHost.append(fallback);
            embedLoadedUrl = cur.embedUrl;
          }
          if (cur.spotifyUri) {
            loadSpotifyAPI().then((API) => {
              if (!isSpotify() || items() !== cur || spController) return;
              const target = document.createElement("div");
              spHost.replaceChildren(target);
              API.createController(target, { uri: cur.spotifyUri, width: "100%", height: cur.height || 160, theme: "dark" }, (ctrl) => {
                spController = ctrl;
                spLoadedUri = cur.spotifyUri;
                ctrl.addListener("playback_update", (e) => {
                  const d = e?.data;
                  if (!d) return;
                  spPlaying = !d.isPaused && !d.isBuffering;
                  spPosMs = Number(d.position) || 0;
                  spDurMs = Number(d.duration) || 0;
                  if (spPlaying) window.pioneer.stopEntry?.();
                  progress();
                  status();
                });
                if (go) { try { ctrl.play(); } catch {} }
              });
            }).catch(() => {});
          }
        }
      } else {
        if (spController) {
          try { spController.pause(); } catch {}
          spController = null;
          spLoadedUri = "";
        }
        spHost.replaceChildren();
        spHost.hidden = true;
        frame.hidden = false;
        if (embedLoadedUrl !== cur.embedUrl) {
          frame.src = cur.embedUrl;
          embedLoadedUrl = cur.embedUrl;
        }
      }
      if (go && !tabCapturing) warn2(t("scNote"));
    }
    function clearOtherEmbed() {
      if (spController) {
        try { spController.pause(); } catch {}
        spController = null;
        spLoadedUri = "";
      }
      spPlaying = false;
      const spHost = $("#spHost");
      if (spHost) {
        spHost.replaceChildren();
        spHost.hidden = true;
      }
      const frame = $("#embedFrame");
      if (frame) {
        if (frame.getAttribute("src") && frame.getAttribute("src") !== "about:blank") {
          frame.src = "about:blank";
        }
        frame.hidden = false;
      }
      embedLoadedUrl = "";
      $("#embedWrap").hidden = true;
    }
    function mountSCTrack(trackUrl, go) {
      const ticket = seq;
      $("#scWrap").hidden = false;
      $("#meter").hidden = !tabCapturing;
      scPlaying = false;
      scPosMs = 0;
      scDurMs = 0;
      scPendingPlay = !!go;
      clearTimeout(scPlayTimer);
      const frame = $("#scFrame");
      // Always set iframe src synchronously so user gesture stays intact even before Widget API loads
      if (!scWidget) {
        if (scLoadedUrl !== trackUrl || !frame.getAttribute("src")) {
          frame.src = buildSCEmbedSrc(trackUrl, go);
          scLoadedUrl = trackUrl;
          scReady = false;
        }
      } else if (scLoadedUrl !== trackUrl) {
        scLoadedUrl = trackUrl;
        scReady = false;
        try {
          scWidget.load(trackUrl, {
            color: "#fc6948",
            auto_play: !!go,
            hide_related: true,
            show_comments: false,
            show_user: true,
            show_reposts: false,
            show_teaser: false,
            visual: false
          });
        } catch {
          frame.src = buildSCEmbedSrc(trackUrl, go);
        }
      } else if (go) {
        if (scReady) {
          scPendingPlay = false;
          try { scWidget.play(); } catch {}
        }
      }
      if (go) {
        scPlayTimer = setTimeout(() => {
          if (ticket === seq && !scPlaying && isSC() && !broken && !tabCapturing) warn2(t("scTapPlay"));
        }, 2200);
      }
      loadSCWidgetAPI().then((Widget) => {
        if (ticket !== seq || !isSC()) return;
        if (!scWidget) bindSCWidget(Widget);
        else if (go && scReady && !scPlaying && scLoadedUrl === trackUrl) {
          scPendingPlay = false;
          try { scWidget.play(); } catch {}
        }
      }).catch(() => {
        // Direct iframe embed still plays even if api.js is blocked!
        if (ticket === seq && !frame.getAttribute("src")) {
          broken = true;
          warn2(t("scOffline"));
          status();
        }
      });
    }
    function progress() {
      if (isRadio()) {
        $("#clock").innerHTML = playing() ? '<span class="liveDot"></span>LIVE · FM' : "FM";
        $("#seek").disabled = true;
        $("#seek").value = playing() ? 1e3 : 0;
        return;
      }
      const t2 = isSC() ? scPosMs / 1e3 : isSpotify() ? spPosMs / 1e3 : audio.currentTime;
      const len = isSC() ? scDurMs / 1e3 : isSpotify() ? spDurMs / 1e3 : audio.duration;
      $("#clock").textContent = duration(t2) + " / " + duration(len);
      $("#seek").disabled = !(len > 0);
      $("#seek").value = len ? Math.round(t2 / len * 1e3) : 0;
    }
    function syncFMGrid() {
      const cur = items();
      shadow.querySelectorAll(".fmCard").forEach((el) => {
        el.classList.toggle("active", !!(cur && isRadio(cur) && cur.url === el.dataset.url));
      });
    }
    function status() {
      const cur = items();
      const scDisplay = cur && isSC(cur) && scSoundCount > 1 && scTrackTitle
        ? `[${scSoundIndex + 1}/${scSoundCount}] ${scTrackTitle}`
        : cur?.name || t("empty");
      $("#song").textContent = cur && isRadio(cur) && cur.freq ? `FM ${cur.freq} · ${cur.name}` : scDisplay;
      $("#position").textContent = cur
        ? (isSC(cur) && scSoundCount > 1 ? `PL ${scSoundIndex + 1}/${scSoundCount}` : pad(idx + 1) + " / " + pad(list.length))
        : "FM / USB";
      $("#toggle").innerHTML = playing() ? '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M6 3l15 9-15 9z"/></svg>';
      $("#toggle").title = t(playing() ? "pause" : "play") + (touch ? "" : " \xB7 K");
      $("#toggle").setAttribute("aria-label", $("#toggle").title);
      $("#back").disabled = $("#next").disabled = !cur;
      const srcKey = broken ? "error" : isRadio(cur) ? "radioSource" : isSC(cur) ? "scSource" : isSpotify(cur) ? "spotifySource" : isYandex(cur) ? "yandexSource" : playing() ? "playing" : cur ? "pause" : "library";
      $("#source").textContent = t(srcKey);
      $("#scWrap").hidden = !isSC(cur);
      $("#embedWrap").hidden = !(isSpotify(cur) || isYandex(cur));
      $("#meter").hidden = isEmbed(cur) && !tabCapturing;
      syncCapBtn();
      syncFMGrid();
      $("#list").querySelectorAll("li").forEach((el, i) => el.classList.toggle("active", i === idx));
      progress();
      oldFrame = "";
      draw();
    }
    function rows() {
      const target = $("#list");
      target.replaceChildren();
      list.forEach((track, i) => {
        const row = document.createElement("li"), song = document.createElement("button"), remove = document.createElement("button");
        const badge = document.createElement("span");
        const bCls = isRadio(track) ? "fm" : isSC(track) ? "sc" : isSpotify(track) ? "sp" : isYandex(track) ? "ym" : "local";
        badge.className = "srcBadge " + bCls;
        badge.textContent = bCls === "fm" ? "FM" : bCls === "sc" ? "SC" : bCls === "sp" ? "SP" : bCls === "ym" ? "ЯМ" : "MP3";
        song.append(badge, document.createTextNode(track.name));
        song.title = track.name;
        song.dataset.index = pad(i + 1);
        song.onclick = () => {
          if (i === idx) toggle();
          else {
            select(i, true);
            if (isEmbed(track)) maybeAutoCapture();
          }
        };
        remove.textContent = "\xD7";
        remove.title = t("remove");
        remove.setAttribute("aria-label", remove.title + " \u2014 " + track.name);
        remove.onclick = () => {
          const was = playing();
          list.splice(i, 1);
          if (i === idx) select(Math.min(i, list.length - 1), was);
          else if (i < idx) idx--;
          rows();
          storage("delete", track.id).catch(() => warn2(t("playlistError")));
        };
        row.append(song, remove);
        target.append(row);
      });
      status();
    }
    function fail() {
      if (!items()) return;
      broken = true;
      warn2(t("badFile", items().name));
      status();
    }
    async function play() {
      if (!items()) return switchTab("radio");
      if (isSC()) {
        window.pioneer.stopEntry?.();
        const cur = items();
        const targetUrl = cur.embedUrl || cur.url;
        if (scWidget && scLoadedUrl === targetUrl) {
          if (scReady) {
            try { scWidget.play(); } catch {}
          } else {
            scPendingPlay = true;
          }
        } else {
          mountSCTrack(targetUrl, true);
        }
        maybeAutoCapture();
        return;
      }
      if (isSpotify()) {
        window.pioneer.stopEntry?.();
        if (spController) {
          try { spController.togglePlay(); } catch {}
        } else {
          mountEmbedTrack(items(), true);
        }
        maybeAutoCapture();
        return;
      }
      if (isYandex()) {
        window.pioneer.stopEntry?.();
        mountEmbedTrack(items(), true);
        maybeAutoCapture();
        return;
      }
      const ticket = seq;
      try {
        enableAudio();
      } catch (err) {
        console.error("Pioneer audio", err);
        warn2(t("fallback"));
      }
      try {
        window.pioneer.stopEntry?.();
        await audio.play();
      } catch (e) {
        if (ticket === seq && e.name !== "AbortError") fail();
      }
    }
    function select(i, go) {
      seq++;
      clearTimeout(scAdvanceTimer);
      audio.pause();
      if (scWidget && scReady) {
        try { scWidget.pause(); } catch {}
      }
      scPlaying = false;
      scPendingPlay = false;
      scSoundCount = 1;
      scSoundIndex = 0;
      scTrackTitle = "";
      radioCorsFallbackTried = false;
      broken = false;
      warn2("");
      if (url) {
        URL.revokeObjectURL(url);
        url = "";
      }
      idx = i;
      const cur = items();
      if (cur && isSC(cur)) {
        clearOtherEmbed();
        audio.removeAttribute("src");
        audio.load();
        save("current", cur.id);
        warn2(tabCapturing ? t("scCapOn") : t("scNote"));
        updateSCFrameHeight();
        mountSCTrack(cur.embedUrl || cur.url, go);
      } else if (cur && (isSpotify(cur) || isYandex(cur))) {
        audio.removeAttribute("src");
        audio.load();
        save("current", cur.id);
        warn2(tabCapturing ? t("scCapOn") : t("scNote"));
        mountEmbedTrack(cur, go);
      } else if (cur && isRadio(cur)) {
        clearOtherEmbed();
        if (tabCapturing) stopTabCapture(true);
        audio.crossOrigin = "anonymous";
        audio.src = cur.url;
        save("current", cur.id);
        if (go) play();
      } else if (cur) {
        clearOtherEmbed();
        if (tabCapturing) stopTabCapture(true);
        audio.crossOrigin = "anonymous";
        url = URL.createObjectURL(cur.file);
        audio.src = url;
        save("current", cur.id);
        if (go) play();
      } else {
        clearOtherEmbed();
        if (tabCapturing) stopTabCapture(true);
        audio.removeAttribute("src");
        audio.load();
      }
      status();
    }
    function toggle() {
      if (isSC()) {
        if (scPlaying && scWidget) {
          try { scWidget.pause(); } catch {}
        } else if (broken) {
          select(idx, true);
        } else {
          play();
        }
        return;
      }
      if (isSpotify()) {
        play();
        return;
      }
      if (isYandex()) {
        warn2(t("scTapPlay"));
        return;
      }
      if (playing()) audio.pause();
      else if (broken) select(idx, true);
      else play();
    }
    function step(delta) {
      if (isSC() && scWidget && scReady && scSoundCount > 1) {
        if (delta > 0 && scSoundIndex < scSoundCount - 1) {
          scSoundIndex++;
          try { scWidget.next(); } catch {}
          status();
          return;
        }
        if (delta < 0 && scSoundIndex > 0) {
          scSoundIndex--;
          try { scWidget.prev(); } catch {}
          status();
          return;
        }
      }
      if (list.length) select((idx + delta + list.length) % list.length, true);
    }
    audio.onended = () => step(1);
    audio.onplay = audio.onpause = audio.onloadedmetadata = status;
    audio.onerror = () => {
      const cur = items();
      if (cur && isRadio(cur) && audio.src === cur.url) {
        if (!radioCorsFallbackTried && !engine && audio.crossOrigin === "anonymous") {
          radioCorsFallbackTried = true;
          audio.removeAttribute("crossorigin");
          audio.src = cur.url;
          audio.play().catch(() => {
            broken = true;
            warn2(t("radioError", cur.name));
            status();
          });
          return;
        }
        broken = true;
        warn2(t("radioError", cur.name));
        status();
        return;
      }
      if (url && audio.src === url) fail();
    };
    audio.ontimeupdate = progress;
    $("#seek").oninput = () => {
      if (isRadio()) return;
      if (isSC()) {
        if (scWidget && scDurMs > 0) scWidget.seekTo(Math.round(scDurMs * $("#seek").value / 1e3));
        progress();
        return;
      }
      if (isSpotify()) {
        if (spController && spDurMs > 0) spController.seek(Math.round(spDurMs * $("#seek").value / 1e3 / 1e3));
        progress();
        return;
      }
      if (audio.duration) audio.currentTime = audio.duration * $("#seek").value / 1e3;
      progress();
    };
    function extractCanonicalSCUrl(html) {
      if (!html) return "";
      const m = String(html).match(/src="[^"]*?[?&]url=([^"&]+)/i);
      if (!m) return "";
      try {
        const decoded = decodeURIComponent(m[1]);
        return /^https:\/\/api\.soundcloud\.com\//i.test(decoded) ? decoded : "";
      } catch {
        return "";
      }
    }
    function switchTab(tab) {
      shadow.querySelectorAll("#srcTabs button").forEach((b) => {
        b.setAttribute("aria-selected", String(b.dataset.tab === tab));
      });
      $("#paneRadio").hidden = tab !== "radio";
      $("#paneStream").hidden = tab !== "stream";
      $("#paneFiles").hidden = tab !== "files";
      const activePane = tab === "radio" ? $("#paneRadio") : tab === "stream" ? $("#paneStream") : $("#paneFiles");
      playTabReveal(activePane, "pio-tab-enter");
    }
    shadow.querySelectorAll("#srcTabs button").forEach((b) => {
      b.onclick = () => switchTab(b.dataset.tab);
    });
    function buildFMGrid() {
      const grid = $("#fmGrid");
      grid.replaceChildren();
      PRESET_STATIONS.forEach((st, i) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "fmCard";
        btn.dataset.url = st.url;
        btn.title = `${st.name} · FM ${st.freq} · ${st.genre}`;
        btn.innerHTML = `<span class="fmTop"><span class="fmFreq">FM ${st.freq}</span><span class="fmTag">${String(i + 1).padStart(2, "0")}</span></span><span class="fmName">${st.name}</span><span class="fmGenre">${st.genre}</span>`;
        btn.onclick = () => tuneStation(st);
        grid.append(btn);
      });
    }
    async function tuneStation(st) {
      if (!readyDone) await ready;
      const existing = list.findIndex((x) => x.kind === "radio" && x.url === st.url);
      if (existing >= 0) {
        if (existing === idx && playing()) toggle();
        else select(existing, true);
        return;
      }
      const item = {
        id: "fm:" + st.id,
        kind: "radio",
        url: st.url,
        freq: st.freq,
        name: st.name,
        order: Math.max(Date.now(), (list.at(-1)?.order || 0) + 1)
      };
      list.push(item);
      rows();
      select(list.length - 1, true);
      storage("put", item).catch(() => {});
    }
    buildFMGrid();
    async function addMediaUrl(raw) {
      const parsed = parseMediaUrl(raw);
      if (!parsed) return warn2(t("scBadUrl"));
      const id = parsed.kind + ":" + parsed.url;
      if (!readyDone) await ready;
      const existing = list.findIndex((x) => x.id === id);
      if (existing >= 0) {
        select(existing, true);
        if (isEmbed(list[existing])) maybeAutoCapture();
        $("#scUrl").value = "";
        return;
      }
      $("#scAdd").disabled = true;
      const item = {
        id,
        kind: parsed.kind,
        url: parsed.url,
        embedUrl: parsed.embedUrl,
        spotifyUri: parsed.spotifyUri || "",
        height: parsed.height || 0,
        isPlaylist: !!parsed.isPlaylist,
        name: parsed.name,
        order: Math.max(Date.now(), (list.at(-1)?.order || 0) + 1)
      };
      list.push(item);
      $("#scUrl").value = "";
      rows();
      const isShortlink = parsed.kind === "soundcloud" && /^https:\/\/on\.soundcloud\.com\//i.test(parsed.url);
      if (!isShortlink) select(list.length - 1, true);
      if (parsed.kind !== "radio") maybeAutoCapture();
      if (parsed.kind === "soundcloud") {
        try {
          const res = await fetch("https://soundcloud.com/oembed?format=json&url=" + encodeURIComponent(parsed.url));
          if (res.ok) {
            const meta = await res.json();
            if (meta?.title) item.name = String(meta.title).slice(0, 200);
            const canonical = extractCanonicalSCUrl(meta?.html);
            if (canonical) item.embedUrl = canonical;
            rows();
            if (isShortlink || (broken && canonical && items() === item)) {
              const at = list.indexOf(item);
              if (at >= 0) select(at, true);
            }
          } else if (isShortlink) {
            select(list.indexOf(item), true);
          }
        } catch {
          if (isShortlink) select(list.indexOf(item), true);
        }
      }
      try {
        await storage("put", item);
      } catch {
        warn2(t("noSpace"));
      }
      $("#scAdd").disabled = false;
    }
    $("#scAdd").onclick = () => addMediaUrl($("#scUrl").value);
    $("#scCap").onclick = $("#scDspBtn").onclick = () => {
      tabDeclined = false;
      toggleTabCapture(false);
    };
    $("#scUrl").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addMediaUrl($("#scUrl").value);
      }
    };
    $("#toggle").onclick = toggle;
    $("#next").onclick = () => step(1);
    $("#back").onclick = () => step(-1);
    $("#add").onclick = () => $("#files").click();
    let readyDone = false;
    const ready = storage("getAll").then((saved2) => {
      list = saved2.sort((a, b) => a.order - b.order);
      if (list.length) select(Math.max(0, list.findIndex((t2) => t2.id === read("current", ""))), false);
      rows();
    }).catch(() => {
      rows();
      warn2(t("session"));
    }).finally(() => {
      readyDone = true;
    });
    async function add(files) {
      await ready;
      const valid = Array.from(files).filter((f) => f.size > 0 && (/\.(mp3|wav|flac|m4a|ogg|opus|aac|webm|oga)$/i.test(f.name) || f.type.startsWith("audio/")));
      if (!valid.length) return warn2(t("choose"));
      let first = -1, lost = false;
      $("#add").disabled = true;
      for (const file of valid) {
        const id = file.name + "|" + file.size + "|" + file.lastModified;
        if (list.some((x) => x.id === id)) continue;
        const item = { id, name: await title(file), file, order: Math.max(Date.now(), (list.at(-1)?.order || 0) + 1) };
        list.push(item);
        if (first === -1) {
          first = list.length - 1;
          rows();
          if (!playing()) select(first, true);
        }
        try {
          await storage("put", item);
        } catch {
          lost = true;
        }
      }
      rows();
      $("#add").disabled = false;
      if (lost) warn2(t("noSpace"));
      else if (first < 0) warn2(t("duplicate"));
    }
    $("#files").onchange = (e) => {
      const files = Array.from(e.target.files);
      e.target.value = "";
      if (files.length) add(files);
    };
    for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => {
      e.preventDefault();
      if (type === "drop" && e.dataTransfer.files.length) {
        if (!isDialogActive(dialog)) show();
        if (isDialogActive(dialog)) add(e.dataTransfer.files);
      }
    });
    const glyphs = {
      " ": [0, 0, 0, 0, 0, 0, 0, 0, 0],
      "-": [0, 0, 0, 0, 31, 0, 0, 0, 0],
      "0": [14, 17, 17, 19, 21, 25, 17, 17, 14],
      "1": [4, 12, 4, 4, 4, 4, 4, 4, 14],
      "2": [14, 17, 1, 1, 2, 4, 8, 16, 31],
      "3": [30, 1, 1, 1, 14, 1, 1, 1, 30],
      "4": [2, 6, 10, 18, 18, 31, 2, 2, 2],
      "5": [31, 16, 16, 16, 30, 1, 1, 1, 30],
      "6": [14, 16, 16, 16, 30, 17, 17, 17, 14],
      "7": [31, 1, 1, 2, 2, 4, 4, 8, 8],
      "8": [14, 17, 17, 17, 14, 17, 17, 17, 14],
      "9": [14, 17, 17, 17, 15, 1, 1, 1, 14],
      A: [14, 17, 17, 17, 31, 17, 17, 17, 17],
      B: [30, 9, 9, 9, 14, 9, 9, 9, 30],
      C: [15, 16, 16, 16, 16, 16, 16, 16, 15],
      D: [30, 9, 9, 9, 9, 9, 9, 9, 30],
      E: [15, 16, 16, 16, 31, 16, 16, 16, 15],
      F: [15, 16, 16, 16, 31, 16, 16, 16, 16],
      G: [15, 16, 16, 16, 23, 17, 17, 17, 15],
      H: [17, 17, 17, 17, 31, 17, 17, 17, 17],
      I: [14, 4, 4, 4, 4, 4, 4, 4, 14],
      J: [7, 2, 2, 2, 2, 2, 2, 18, 12],
      K: [17, 17, 18, 20, 24, 20, 18, 17, 17],
      L: [16, 16, 16, 16, 16, 16, 16, 16, 15],
      M: [17, 27, 27, 21, 21, 17, 17, 17, 17],
      N: [17, 25, 25, 21, 21, 19, 19, 17, 17],
      O: [14, 17, 17, 17, 17, 17, 17, 17, 14],
      P: [30, 17, 17, 17, 30, 16, 16, 16, 16],
      Q: [14, 17, 17, 17, 17, 17, 21, 18, 13],
      R: [30, 17, 17, 17, 30, 18, 18, 17, 17],
      S: [15, 16, 16, 16, 14, 1, 1, 1, 30],
      T: [31, 4, 4, 4, 4, 4, 4, 4, 4],
      U: [17, 17, 17, 17, 17, 17, 17, 17, 14],
      V: [17, 17, 17, 17, 17, 10, 10, 4, 4],
      W: [17, 17, 17, 17, 21, 21, 21, 27, 17],
      X: [17, 17, 10, 10, 4, 10, 10, 17, 17],
      Y: [17, 17, 17, 10, 4, 4, 4, 4, 4],
      Z: [31, 1, 1, 2, 4, 8, 16, 16, 31],
      \u0411: [31, 16, 16, 16, 30, 17, 17, 17, 30],
      \u0412: [30, 17, 17, 17, 30, 17, 17, 17, 30],
      \u0413: [31, 16, 16, 16, 16, 16, 16, 16, 16],
      \u0414: [7, 9, 9, 9, 9, 9, 9, 31, 17],
      \u0401: [10, 0, 31, 16, 30, 16, 16, 16, 31],
      \u0416: [21, 21, 21, 14, 4, 14, 21, 21, 21],
      \u0417: [30, 1, 1, 1, 14, 1, 1, 1, 30],
      \u0418: [17, 17, 19, 19, 21, 25, 25, 17, 17],
      \u0419: [10, 4, 17, 19, 19, 21, 25, 25, 17],
      \u041B: [7, 9, 9, 9, 9, 9, 9, 9, 17],
      \u041F: [31, 17, 17, 17, 17, 17, 17, 17, 17],
      \u0423: [17, 17, 17, 17, 15, 1, 1, 1, 30],
      \u0424: [4, 14, 21, 21, 21, 21, 14, 4, 4],
      \u0426: [18, 18, 18, 18, 18, 18, 18, 31, 1],
      \u0427: [17, 17, 17, 17, 15, 1, 1, 1, 1],
      \u0428: [21, 21, 21, 21, 21, 21, 21, 21, 31],
      \u0429: [21, 21, 21, 21, 21, 21, 21, 31, 1],
      \u042A: [24, 8, 8, 8, 14, 9, 9, 9, 14],
      \u042B: [17, 17, 17, 17, 25, 21, 21, 21, 25],
      \u042C: [16, 16, 16, 16, 30, 17, 17, 17, 30],
      \u042D: [30, 1, 1, 1, 15, 1, 1, 1, 30],
      \u042E: [18, 21, 21, 21, 29, 21, 21, 21, 18],
      \u042F: [15, 17, 17, 17, 15, 5, 9, 17, 17],
      ".": [0, 0, 0, 0, 0, 0, 0, 0, 4],
      ",": [0, 0, 0, 0, 0, 0, 0, 4, 8],
      ":": [0, 0, 4, 0, 0, 0, 4, 0, 0],
      "/": [1, 1, 2, 2, 4, 8, 8, 16, 16],
      "!": [4, 4, 4, 4, 4, 4, 0, 0, 4],
      "?": [14, 17, 1, 2, 4, 4, 0, 0, 4],
      "+": [0, 0, 4, 4, 31, 4, 4, 0, 0],
      "&": [12, 18, 18, 12, 8, 21, 18, 18, 13],
      "'": [4, 4, 8, 0, 0, 0, 0, 0, 0],
      "(": [2, 4, 8, 8, 8, 8, 8, 4, 2],
      ")": [8, 4, 2, 2, 2, 2, 2, 4, 8],
      "_": [0, 0, 0, 0, 0, 0, 0, 0, 31],
      "#": [0, 10, 10, 31, 10, 31, 10, 10, 0],
      '"': [10, 10, 10, 0, 0, 0, 0, 0, 0]
    };
    for (const [a, b] of Object.entries({ \u0410: "A", \u0415: "E", \u041A: "K", \u041C: "M", \u041D: "H", \u041E: "O", \u0420: "P", \u0421: "C", \u0422: "T", \u0425: "X", \u0406: "I", "[": "(", "]": ")", "\u2014": "-", "\u2013": "-", "\u2019": "'", "\xB7": "." })) glyphs[a] = glyphs[b];
    let start = 0, lastText = "", letters = [], movieFace = null, seekRevision = 0;
    audio.addEventListener("seeking", () => seekRevision++);
    const onColor = "#e1ecf5";
    function draw() {
      if (!ctx) return;
      const curItem = items();
      const lcdText = curItem
        ? (isRadio(curItem) && curItem.freq ? `FM ${curItem.freq} ${curItem.name}`
          : isSC(curItem) && scSoundCount > 1 && scTrackTitle ? scTrackTitle
          : curItem.name)
        : "--FM / USB--";
      const message = movieFace?.message ?? (broken ? "FILE ERROR" : String(lcdText || "--FM / USB--").toUpperCase());
      const on = movieFace?.on ?? playing(), off = movieFace?.off ?? muted;
      const now = performance.now();
      if (lastText !== message) {
        lastText = message;
        start = now;
        letters = Array.from(message.normalize("NFC")).map((c) => glyphs[c] || glyphs[c.normalize("NFD")[0]] || glyphs["?"]);
      }
      const wide = letters.length > 14;
      const cycle = (letters.length + 3) * 340 + 1450;
      const offset = movieFace?.offset ?? (wide ? Math.floor(Math.max(0, (now - start) % cycle - 1450) / 340) : 0);
      const key = [message, offset, on, off].join("|");
      if (key === oldFrame) return;
      oldFrame = key;
      ctx.fillStyle = "#0c1015";
      ctx.fillRect(0, 0, 1344, 320);
      ctx.save();
      ctx.translate(672, 202);
      ctx.transform(1, 0, -0.14, 1, 0, 0);
      ctx.fillStyle = onColor;
      ctx.beginPath();
      for (let i = 0; i < Math.min(14, letters.length); i++) {
        const rows2 = letters[(offset + i) % (letters.length + 3)];
        if (!rows2) continue;
        const pos = (i - (Math.min(14, letters.length) - 1) / 2) * 91;
        for (let y = 0; y < 9; y++) for (let x = 0; x < 5; x++) {
          if (!(rows2[y] & 16 >> x)) continue;
          const u = pos + (x - 2) * 15.2, v = (y - 4) * 19.5;
          const h = 4.8, k = 6.05;
          ctx.moveTo(u - h + 1, v - k);
          ctx.lineTo(u + h, v - k);
          ctx.lineTo(u + h, v + k - 1.6);
          ctx.lineTo(u + h - 1.6, v + k);
          ctx.lineTo(u - h, v + k);
          ctx.lineTo(u - h, v - k + 1);
          ctx.closePath();
        }
      }
      ctx.fill();
      ctx.translate(0, -146);
      for (let y = 0; y < 3; y++) for (let x = 0; x < 26 + y; x++) {
        ctx.fillStyle = onColor;
        ctx.fillRect(-492 + x * 16, y * 16 - 23, 10.5, 10.5);
      }
      ctx.fillStyle = onColor;
      if ((movieFace?.loaded ?? !!items()) && !on) {
        ctx.fillRect(-598, -17, 13, 35);
        ctx.fillRect(-574, -17, 13, 35);
      } else if (on) {
        ctx.beginPath();
        ctx.moveTo(-596, -18);
        ctx.lineTo(-559, 0);
        ctx.lineTo(-596, 18);
        ctx.fill();
      }
      ctx.fillRect(222, -19, 141, 42);
      ctx.fillStyle = "#000";
      ctx.font = "900 41px Arial";
      ctx.textBaseline = "middle";
      ctx.fillText(off ? "MUTE" : "S.Rtrv", 228, 4, 126);
      ctx.strokeStyle = onColor;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(449, -12);
      ctx.lineTo(502, -12);
      ctx.lineTo(492, -22);
      ctx.moveTo(506, 9);
      ctx.lineTo(453, 9);
      ctx.lineTo(463, 19);
      ctx.stroke();
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.moveTo(530, -17);
      ctx.lineTo(545, -17);
      ctx.lineTo(574, 15);
      ctx.lineTo(588, 15);
      ctx.moveTo(530, 15);
      ctx.lineTo(545, 15);
      ctx.lineTo(574, -17);
      ctx.lineTo(588, -17);
      ctx.stroke();
      ctx.restore();
      lcd.needsUpdate = true;
      if (mode() === "run" || focus) dirty();
    }
    function release() {
      if (focus) {
        focus = false;
        dirty();
      }
    }
    function show() {
      if (isDialogActive(dialog)) {
        closeDialogAnimated(dialog, { duration: 190 });
        return;
      }
      if (busy()) return;
      if (currentLanguage !== northLocale.langCode()) labels();
      release();
      pauseGame();
      loadSCWidgetAPI().catch(() => {});
      openDialogAnimated(dialog);
      showLevel(bar.value, crest.value);
      $(touch ? "#close" : "#add").focus({ preventScroll: true });
      dialog.scrollTop = 0;
      status();
    }
    $("#open").onclick = $("#close").onclick = show;
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) closeDialogAnimated(dialog, { duration: 190 });
    });
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      closeDialogAnimated(dialog, { duration: 190 });
    });
    dialog.addEventListener("close", () => {
      $("#open").blur();
      window.focus();
    });
    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const code = e.code;
      if (isDialogActive(dialog)) {
        const innerTarget = e.composedPath?.()[0] || e.target;
        const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(innerTarget?.tagName) || innerTarget?.isContentEditable;
        e.stopImmediatePropagation();
        if (code === "Escape") {
          e.preventDefault();
          if (!e.repeat) show();
          return;
        }
        if (typing) return;
        if (code === "KeyL" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (!e.repeat) fullscreen();
          return;
        }
        if (code === "KeyM") {
          e.preventDefault();
          if (!e.repeat) toggleMaster();
          return;
        }
        if (code === "KeyO") {
          e.preventDefault();
          if (!e.repeat) show();
          return;
        }
        if (!["KeyK", "BracketLeft", "BracketRight"].includes(code)) return;
      } else if (busy() || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      if (!["KeyO", "KeyK", "BracketLeft", "BracketRight", "KeyI"].includes(code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (code === "KeyI") {
        if (mode() === "run") {
          focus = true;
          dirty();
        }
        return;
      }
      if (code === "KeyO" || !list.length && !dialog.open) show();
      else if (code === "KeyK") toggle();
      else step(code === "BracketLeft" ? -1 : 1);
    }, true);
    window.addEventListener("keyup", (e) => {
      if (e.code === "KeyI") release();
    }, true);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && !tabCapturing) {
        audio.pause();
        if (scWidget && scReady) {
          try { scWidget.pause(); } catch {}
        }
        if (spController) {
          try { spController.pause(); } catch {}
        }
      }
    });
    let lastUiKey = "", uiTick = 0;
    const pioneerTick = () => {
      if (document.hidden || document.body.classList.contains("photoActive")) return;
      const m = mode();
      if (m !== "run") release();
      const panelOn = m === "pause" || m === "done";
      const isBusy = !!busy();
      const openHidden = isBusy || (touch ? true : !["pause", "done"].includes(m)) || isDialogActive(dialog);
      const langNow = northLocale.langCode();
      const uiKey = (panelOn ? 1 : 0) + "|" + (openHidden ? 1 : 0) + "|" + (isBusy ? 1 : 0) + "|" + langNow;
      if (uiKey !== lastUiKey) {
        lastUiKey = uiKey;
        host.toggleAttribute("data-panel", panelOn);
        if (currentLanguage !== langNow) labels();
        setPanelVisible($("#open"), !openHidden, { duration: 180 });
        if (pauseButton) pauseButton.disabled = isBusy;
      }
      if (!dialog.open && !playing() && !movieFace) return;
      // Redraw LCD at full 10 Hz only while music is actively playing or scrolling; idle check ~4 Hz
      const activeAudio = playing() && !muted && letters.length > 14;
      if (activeAudio || (++uiTick % 3 === 0)) draw();
    };
    setInterval(pioneerTick, 100);
    return {
      bind(refresh, pause, getMode, blocked, masterSwitch, screen) {
        toggleMaster = masterSwitch;
        fullscreen = screen;
        dirty = refresh;
        mode = getMode;
        busy = blocked;
        pauseGame = pause;
        document.body.append(host);
        setPanelVisible($("#open"), !(busy() || !["pause", "done"].includes(mode())), { duration: 180 });
        release();
        bindButtons();
      },
      attach(canvas, texture) {
        ctx = canvas.getContext("2d", { alpha: false });
        lcd = texture;
        lastText = oldFrame = "";
        draw();
      },
      cabinForMovie: createCabin,
      captureMusic() {
        const item = items(), on = playing();
        const elapsed = performance.now() - start, cycle = (letters.length + 3) * 340 + 1450;
        const offset = letters.length > 14 ? Math.floor(Math.max(0, elapsed % cycle - 1450) / 340) : 0;
        return {
          audible: !!item && !isEmbed(item) && !isRadio(item) && on && !muted && volume > 0 && !broken && !audio.seeking && audio.readyState >= 2,
          file: item?.file,
          position: isSC(item) ? scPosMs / 1e3 : isSpotify(item) ? spPosMs / 1e3 : audio.currentTime,
          volume,
          settings,
          processed: !!engine && !unprocessed,
          revision: seq + ":" + seekRevision,
          display: { message: lastText, loaded: !!item, on, off: muted, level: bar.value, peak: crest.value, focus, offset }
        };
      },
      playback(face) {
        movieFace = face;
        if (face) {
          bar.value = face.level;
          crest.value = face.peak;
        } else {
          oldFrame = "";
          wakeLevel();
        }
        draw();
      },
      get focus() {
        return movieFace?.focus ?? focus;
      },
      get playing() {
        return playing();
      },
      get open() {
        return dialog.open;
      },
      mix,
      linkLevel,
      state() {
        return { idx, count: list.length, title: lastText, playing: playing(), time: audio.currentTime, volume, level: bar.value, peak: crest.value, graph: engine?.ac.state, preset: settings, bypass: unprocessed, muted, focus, mode: mode(), busy: busy(), error: audio.error?.message };
      }
    };
  })();

  return window.pioneer;
}
