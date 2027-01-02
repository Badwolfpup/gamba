# Gamba

[English](README.md) · **Svenska**

Räknar på Stryktipset och Europatipset: hur troliga matcherna är, vilka system det går att bygga av dem och vad
systemen beräknas ge. Ett program för Windows och en app för Android som håller varandra uppdaterade.

Den fungerar bara för de här två spelen, som drivs av Svenska Spel. Appen är på svenska och är mest till nytta för den som
spelar i Sverige.

**[Hämta för Windows](https://github.com/Badwolfpup/gamba/releases/latest/download/Gamba-win-Setup.exe)** ·
**[Hämta för Android](https://github.com/Badwolfpup/gamba/releases/latest/download/Gamba.apk)**

![En öppen omgång: systemen till vänster, det valda systemets matcher och tecken till höger](docs/bilder/vecka.webp)

Omgångarna på bilderna är påhittade.

## Vad den gör

- **Räknar ut chanserna.** Svenska Spels odds, med spelbolagets marginal borttagen, ger varje match chanserna för 1, X och 2.
- **Bygger system.** Sju system per omgång, från 128 till ungefär 1 000 rader. De väger chansen att få 13 rätt mot vad
  raden beräknas ge, eftersom en rad som många andra också har ger lite.
- **Låter dig bygga egna.** Sätt det du är säker på och låt appen optimera resten, med grupper, U-tecken, garanti och
  lägsta utdelning.
- **Visar läget bakom varje match.** Ligatabell, form, senaste matcher och inbördes möten, hemma och borta, med mål, röda kort och
  statistik för varje match.
- **Följer omgången.** Liveställning, vad varje system har kvar och vad det ger om allt slutar nu.
- **Rättar och för statistik**, så att det syns hur nära systemen faktiskt kommer.

Appen lämnar aldrig in något spel. Den gör en fil med raderna, som du själv laddar upp hos Svenska Spel om du vill spela.

| Bygg eget system | En omgång som pågår |
|---|---|
| ![Redigeraren för egna system](docs/bilder/editor.webp) | ![Två system bredvid varandra medan matcherna spelas](docs/bilder/live.webp) |

![På telefonen: omgången, ett system och redigeraren](docs/bilder/telefon.webp)

## Installera

**Windows:** kör installationsfilen. Programmet är inte signerat, så Windows kan varna första gången: välj *Mer
information* och sedan *Kör ändå*. Det uppdaterar sig självt.

**Android 8 eller senare:** öppna filen på telefonen. Appen finns inte i Google Play, så Android frågar om webbläsaren får
installera appar. Appen säger till när det finns en ny version.

Första gången hämtar appen resultaten till matchstatistiken och sin egen modell. För att koppla ihop telefon och dator: *Inställningar* på
datorn visar en kod som telefonen läser av. De synkar över det egna nätet, krypterat och utan konto eller server.

## Vad den inte klarar

De flesta omgångar fungerar direkt. Har en match inga odds än räknas den med appens egen modell. Stavar Svenska Spel då ett lag på
ett annat sätt än resultaten frågar appen vilket lag det är, med de mest lika namnen först, och minns svaret.

Systemen är inte provade på omgångar med många cupmatcher eller landskamper, så appen avråder från dem. Och om Svenska Spel eller football-data.co.uk gör om sina sidor kan det behövas en ny version av appen.

## Var uppgifterna kommer ifrån

- **Matchresultat:** [football-data.co.uk](https://www.football-data.co.uk/). Den här säsongen och de tre före.
- **Omgångar, folkets procent, odds, liveställning och utdelning:** Svenska Spels öppna spelsidor.
- **Cupmatcher, mål, kort och matchstatistik:** ESPN:s öppna sidor.
- **Rättade lagnamn:** [`lagnamn.json`](lagnamn.json) här, så att ett rättat namn når alla appar.

Varje installation hämtar uppgifterna själv, direkt därifrån. Inga resultat eller omgångar ligger här eller i
installationsfilerna. Gamba är ett fristående hobbyprojekt och har ingen koppling till Svenska Spel,
football-data.co.uk eller ESPN. Företräder du någon av dem och har synpunkter, öppna ett ärende här så rättar jag eller tar bort.

## Hur den räknar

**Chanserna** kommer från Svenska Spels odds med spelbolagets marginal borttagen. I ett prov på 191 gamla omgångar gav det alla sju
systemen större chans till 13 rätt än appens egen modell.

**Modellen** tar över för en match utan odds. Den är en Dixon-Coles-modell: varje lags styrka i anfall och försvar beräknas ur
resultaten i 17 ligor, med mest vikt på de senaste, och hemmafördelen räknas per liga. Den tränas i appen, även på telefonen,
varje gång en omgång skapas eller uppdateras, och det den säger sparas med omgången, så att odds och modell går att jämföra i
efterhand.

**Utdelningen** uppskattas från folkets procent och den väntade omsättningen: hur många andra väntas ha samma rad?

**Systemen** letas fram med en girig sökning och sedan simulerad kylning (*simulated annealing*), under regler för antal
rader, spikar, garanti och lägsta utdelning.

Det är uppskattningar, inget sätt att tjäna pengar. Av varje insatt krona går 65 öre tillbaka till spelarna, och 13 rätt
är sällsynt även med ett stort system.

## Hur den är byggd

En kodbas i TypeScript för båda apparna.

| Mapp | Innehåll |
|---|---|
| `engine/` | Ren beräkning: modellen, utdelningen, systemen, optimeringen och rättningen |
| `core/` | Appen utan skärm: hämtning, lagring och synk |
| `src/` | Gränssnittet i React, samma för dator och telefon |
| `desktop/` | Windows-programmet: Electron, uppdateras med Velopack |
| `phone/` | Android-appen: Capacitor, med beräkningen i appen |
| `test/`, `scripts/` | Kontroller och byggen |

```bash
npm install
npm run typecheck
npm run desktop      # programmet, i dist-desktop/
```

Android-appen byggs med `npm run phone` och behöver Android SDK, JDK 21 och en egen signeringsnyckel.

### Byggd med AI

Jag bestämde vad appen skulle göra, provade den på riktiga omgångar och styrde hur den blev. Koden är skriven av
[Claude Code](https://claude.com/claude-code). Instruktionerna den arbetar efter ligger i `CLAUDE.md`.

## Spela ansvarsfullt

Åldersgränsen är 18 år. Om spelandet känns som ett problem finns hjälp på [stodlinjen.se](https://www.stodlinjen.se/).

## Licens

[MIT](LICENSE). Typsnitten Inter och Space Grotesk har SIL Open Font License.
