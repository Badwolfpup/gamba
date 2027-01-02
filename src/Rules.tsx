import { T, card, h1, h2 } from './theme'

const PARTS: { title: string; rows: [string, string][] }[] = [
  { title: 'Grunden', rows: [
    ['Vad appen gör', 'Den räknar ut chanserna i omgångens 13 matcher, bygger system efter dem och visar vad systemen beräknas ge. Du spelar själv hos Svenska Spel; appen lämnar aldrig in något.'],
    ['Chanserna', 'De kommer från Svenska Spels odds, med spelbolagets marginal borttagen. I ett prov på 191 gamla omgångar gav det större chans till 13 rätt i alla sju systemen än appens egen modell.'],
    ['Modellen', 'Lagens styrka i anfall och försvar beräknas ur resultaten i 17 ligor, med mest vikt på de senaste matcherna. Den används bara för matcher som inte har några odds än. De märks "inga odds". I övriga räknar den i bakgrunden, så att det går att jämföra i efterhand. Omgångar från före version 1.1.7 är byggda på modellen.'],
    ['Okända lagnamn', 'Saknar en match odds och Svenska Spel stavar laget på ett annat sätt än resultaten, frågar appen vilket lag det är, med de mest lika namnen först, och minns svaret.'],
    ['Cup och landskamper', 'Systemen är inte provade på sådana omgångar. Appen varnar när kupongen har sådana matcher, och det är bäst att hoppa över omgången. Omgångar med tre eller fler räknas för sig i statistiken.'],
    ['När det inte går', 'De flesta omgångar fungerar direkt. Udda omgångar med många cupmatcher, landskamper eller ovanliga ligor kan bli dåliga eller inte gå att räkna alls. Om Svenska Spel eller football-data.co.uk gör om sina sidor kan det behövas en ny version av appen.'],
  ] },
  { title: 'Utdelningen', rows: [
    ['Folket avgör', 'Varje rätt rad delar potten med alla andra som har den. En rad med bara favoriter delas av många och ger lite; skrällar ger mycket. Hur stor potten är spelar mindre roll än hur jämn omgången är.'],
    ['En uppskattning', 'Den beräknade utdelningen kommer från folkets procent och den väntade omsättningen. Den verkliga blir ofta upp till en halv gång högre eller lägre.'],
    ['Rullpott', 'De "10 miljonerna" på Stryktipset är vad en ensam vinnare garanteras, inte potten. Appen räknar med 26 % av omsättningen, eller Svenska Spels siffra när pengar har rullat över.'],
  ] },
  { title: 'Systemen appen bygger', rows: [
    ['m7h', 'Sex spikar och sju halvgarderingar, 128 rader. De osäkraste matcherna garderas. Räcker inte utdelningen till 10 000 kr garderas mot någon av folkets favoriter, men aldrig mot en på 80 % eller mer.'],
    ['Halvgardering', 'Det troligaste tecknet och krysset. Krysset hoppas bara över när chansen för det är under 22 %.'],
    ['U-system', 'u200, u500 och u1000 har högst så många rader. Matcherna ligger i färgade grupper med villkor som "2–4 av 5 rätt". Bara rader som uppfyller alla villkor och beräknas ge nog spelas. U-tecknet, med en list under, är det som räknas som rätt.'],
    ['Lägsta utdelning', '20 000, 50 000 och 100 000 kr. En rad stryks först när den beräknas ge under 60 % av det. Når inget system garantin sänks utdelningen stegvis, aldrig garantin.'],
    ['Garanti', 'Hur ofta en spelad rad har 13 rätt när villkoren håller. Systemen byggs för minst 90 %.'],
    ['P-system', 'p200, p500 och p1000 spelar varje rad inom tecknen som beräknas ge minst 20 000, 50 000 eller 100 000 kr, med 5 % marginal. Inga grupper och ingen garanti. På en omgång med tydliga favoriter blir det en lott.'],
    ['Spikar', 'Minst tre. Högst sex, fem och fyra för 200, 500 och 1 000 rader. Det går att ändra under Justera systemet.'],
  ] },
  { title: 'En omgång', rows: [
    ['Skapa', 'Nästa omgång visar matcherna först. Där kan du sätta tecken som alla U- och P-system ska ha. Två tecken är minst en halvgardering: systemet får bredda den. M håller garderingen utanför grupperna i U-systemen, U lägger den alltid i en grupp. Med U kan du också välja U-tecken, annars väljer modellen. Utan M och U bestämmer systemet själv.'],
    ['Statistik för en match', 'Klicka på lagen i en omgång, så visas ligatabellen, båda lagens senaste matcher och deras inbördes möten. Välj alla, hemma eller borta, och slå av cupmatcherna om du vill. Klicka på en match för mål, röda kort och statistik. xG finns bara för ligamatcher från säsongen 2026/27. Siffrorna är till för dig: systemen räknas på oddsen.'],
    ['Flytta en gardering', 'Öppna systemet med Kopiera till editorn. Gör matchen till spik och sätt ett tecken till på en annan match: den tar över platsen, med samma grupp och villkor, och inget annat ändras. Raden Före → nu visar skillnaden mot systemet som det var. Det kopierade systemet ligger kvar orört.'],
    ['Uppdatera', 'Folkets procent rör sig fram till spelstopp. Uppdatera hämtar dem och oddsen och bygger om systemen, men bara när du trycker. Gör det strax innan du spelar.'],
    ['Markera som spelad', 'Gör det när du har spelat ett system. Då ändras det inte av en uppdatering, och insatsen och vinsten räknas. Dina egna system räknas alltid som spelade.'],
    ['Lämna in', 'Fil till Svenska Spel ger en textfil med raderna. På en dator laddar du upp den under Mer, Externa systemspel. Det går inte på telefonen, så synka till datorn och gör filen där.'],
    ['När matcherna har börjat', 'Systemen är låsta. Live visar ställningen, vad systemen har kvar och vad de vinner om det slutade nu. Matcher som inte har börjat räknas då som kryss.'],
    ['Rättning', 'Fyra timmar efter sista avspark hämtas resultatet och utdelningen, nästa gång appen är öppen.'],
  ] },
  { title: 'Egna system', rows: [
    ['Fyra sorter', 'M: alla kombinationer av dina tecken. U: grupper med villkor. R: en publicerad nyckel som ger minst 12 rätt när tecknen håller. P: raderna över en utdelning.'],
    ['Optimera resten', 'Sätt det du är säker på, så fyller appen i resten inom ditt högsta antal rader. Det du själv har satt ändras inte. Det appen valde är svagare i färgen.'],
    ['Utkast', 'Ett system du inte är klar med kan sparas som utkast. Det spelas och räknas inte, och tas bort när omgången startar.'],
  ] },
]

export default function Rules() {
  return (
    <div className="g-page" style={{ maxWidth: 820, margin: '0 auto', padding: '24px clamp(12px, 3vw, 28px) 48px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h1 style={h1}>Så fungerar det</h1>
      {PARTS.map((p) => (
        <section key={p.title} style={{ ...card, padding: 18 }}>
          <h2 style={{ ...h2, marginBottom: 6 }}>{p.title}</h2>
          <dl style={{ margin: 0 }}>
            {p.rows.map(([name, what]) => (
              <div key={name} className="g-rule"><dt style={{ fontWeight: 600, fontSize: 14 }}>{name}</dt><dd style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: T.muted }}>{what}</dd></div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}
