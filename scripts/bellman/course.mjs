/**
 * "I Bellmans fotspår" — a walk through Gamla stan, Stockholm, with Carl Michael Bellman
 * (1740–1795), his figures and his songs. Built for the AudioWorld demo film (scripts/admin-film).
 *
 * From Kornhamnstorg along Österlånggatan and Skeppsbron, up Slottsbacken to the palace, past
 * Storkyrkan to Riddarhustorget, through Yxsmedsgränd or Västerlånggatan to Stortorget, and back to
 * Den Gyldene Freden (~2.3 km, ~40 min). A guide, Elsa, tells what is known; Bellman, Fredman,
 * Ulla Winblad, Corporal Mollberg and Gustav III speak (their words are invented) and the songs are
 * sung with Bellman's own words (1790/1791, public domain) to new melodies.
 *
 *   Järntorget      directional sound (Bellman at the bank) · Fredman in the gutter at Kryp-In (flag)
 *   Gaffelgränd     acoustic zone with occlusion (the tavern Terra Nova) · a song on a loop with a pause
 *   Skeppsbron      harbour zone · circling gulls · a triggered path (Movitz rows off, singing)
 *   Slottet         directional (the king) · stand still to hear a hidden sound (Bellman in the cell)
 *   Storkyrkan      bells on a shared clock, high up · jackdaws circling the tower
 *   Storkyrkobrinken  a guided path with stops that waits for you (Bellman leads the way)
 *   Riddarhustorget a follow-the-user sound swaying from ear to ear (drunk Fredman) · two next sounds
 *   Yxsmedsgränd / Västerlånggatan  an exclusive choice (Ulla or Mollberg) · a jumpscare
 *   Stortorget → Freden  flag-gated codas and finale · language variants (sv/en)
 *
 * This file is the whole course: manuscripts, songs, sound-effect prompts, mixes, geometry and
 * zones. render.mjs turns it into audio and build.mjs into a .audioworld bundle.
 *
 * Geometry: placed on OpenStreetMap (© OpenStreetMap contributors, ODbL), routed with OSRM.
 * History: Svenskt biografiskt lexikon (Jean Fredman), Svenskt kvinnobiografiskt lexikon
 * (Maria Kristina Kiellström), sv.wikipedia.org (Carl Michael Bellman, Södra Bankohuset, Gaffelgränd,
 * Terra Nova, Kolmätargränd, Stora Bollhuset, Börshuset, Den gyldene freden, Stockholms slott),
 * bellman.net, and the texts of Fredmans epistlar (1790) and Fredmans sånger (1791).
 */

// --- Voices (ElevenLabs) ----------------------------------------------------------------------
export const VOICES = {
  elsa: 'cQz1wHFijNng0sHOvPtD', // the guide: calm, warm Swedish woman
  bellman: 'riYS4nLb7SLhIdzQLnHh', // "Bellman – Skalden": witty, theatrical baritone
  fredman: 'EHMSSrY0LRG6x9YPzBp7', // "Bellman – Fredman": old, hoarse, slurring watchmaker
  ulla: 'SIoqeuz1ai9RRYTzIB2h', // "Bellman – Ulla": lively, laughing
  kungen: 'N2t35jiQFyiUdIeCnxZD', // "Bellman – Kungen": refined, theatrical king
  mollberg: '6MuG7W2I4HAxP8rwUO6Z', // a gruff baritone: Corporal Mollberg
  vakt: 'VUqx2tnj3nsVlSHUNKjY', // a weathered man: the old men with swords
};
export const TTS_MODEL = 'eleven_v4';

// --- Spoken lines (eleven_v4 audio tags in brackets; years written out for pronunciation) ----
export const LINES = {
  // Kornhamnstorg: the welcome (also in English)
  welcome_sv: ['elsa', `[warmly] Välkommen till Gamla stan, och välkommen i Carl Michael Bellmans fotspår. Jag heter Elsa, och jag går med dig i dag. [pause] Titta över vattnet, mot Södermalm. Där föddes Bellman, den fjärde februari sjuttonhundrafyrtio. Men det var här, i gränderna på Stadsholmen, som hans visor utspelar sig. Krogar, torg och trappor som finns kvar än i dag. [pause] På vägen möter du Bellman själv, och några av figurerna i hans sånger: urmakaren Fredman, Ulla Winblad, korpral Mollberg, och kungen. Det de säger har vi diktat ihop, men platserna och åren är riktiga. Och visorna sjungs med Bellmans egna ord, till nya melodier. [pause] Rundan är drygt två kilometer och tar omkring fyrtio minuter. Följ pilen på skärmen. Vi börjar på Järntorget, där borta till höger.`],
  welcome_en: ['elsa', `[warmly] Welcome to Gamla stan, the old town, and welcome to a walk in the footsteps of Carl Michael Bellman, Sweden's great eighteenth-century poet and songwriter. My name is Elsa, and I'll walk with you today. [pause] Look across the water, towards Södermalm. That's where Bellman was born, in seventeen forty. But his songs take place here, in the lanes of the old town: taverns, squares and stairs that are still here today. [pause] Along the way you'll meet Bellman himself and some of the characters from his songs. They speak Swedish, and their words are made up, but the places and the years are real, and the songs are sung with Bellman's own words, to new tunes. [pause] The walk is just over two kilometres and takes about forty minutes. Follow the arrow on your screen. We start at Järntorget, the square over there on your right.`],

  // Järntorget: Bellman at the bank
  banken: ['bellman', `[cheerfully] Goddag, goddag! Carl Michael Bellman, till er tjänst. [pause] Ser ni huset bakom mig? Banken. Riksens ständers bank. Hit kom jag som sjuttonåring, för att lära mig räkna andras pengar. Lön? [laughs] Nej, lön fick jag inte. Jag var extra ordinarie, och det betyder att man arbetar gratis och hoppas på framtiden. [pause] Mina egna pengar räknade jag sämre. Sjuttonhundrasextiotre var skulderna så stora att jag, säger man, fick fly till Norge. [pause] Men hör ni? Där borta, i rännstenen vid krogen Kryp-In, ligger min vän Fredman. Gå och titta till honom. Försiktigt.`],

  // Kryp-In: Fredman in the gutter (then he sings epistle 23)
  fredman_kryp: ['fredman', `[groaning, slurred] Mm … vad … är det morgon redan? [pause] Låt mig ligga. Här vid Kryp-In ligger man bra, med banken mitt emot och himlen ovanför. [sighs] Vet du vad Bellman gjorde med mig? Han lade mig här i rännstenen en sommarnatt, och lät mig förbanna min egen mor, för att hon alls satte mig till världen. [weakly] Lyssna …`],

  // Österlånggatan: the real Fredman
  osterlang: ['elsa', `Fredman fanns på riktigt. Jean Fredman var urmakare här i staden, och skötte bland annat urverket i Storkyrkans torn. Han dog i maj sjuttonhundrasextiosju. [pause] Ändå låter Bellman honom ligga i rännstenen vid Kryp-In en sommarnatt sjuttonhundrasextioåtta, året efter hans död. Bellmans Fredman är alltså en diktad figur med en verklig mans namn. Hur väl de två kände varandra vet ingen. [pause] Sjuttonhundranittio kom Fredmans epistlar ut, åttiotvå sånger om Fredman och hans vänner, och året därpå Fredmans sånger. [pause] Gå vidare längs Österlånggatan.`],

  // Gaffelgränd: the tavern Terra Nova
  gaffel: ['elsa', `Här till höger, i Gaffelgränd, låg krogen Terra Nova, vid hörnet mot Lilla Hoparegränd. Två av epistlarna tillägnade Bellman de trogna bröderna och gubbarna på Terra Nova. [pause] Granne var sjömanshuset, och gästerna var sjömän, bärare och hantverkare. Och från sjuttonhundrasjuttiofem drevs krogen av Anna Stina Liskou. [pause] Gå in i gränden. Därinne sjunger bröderna den femte epistelns supvisa: Käre bröder, så låtom oss supa i frid. Lägg märke till hur ljudet förändras när du kliver in.`],

  // Skeppsbron: the rowers' stairs
  rodd: ['elsa', `Det här är Skeppsbron, stadens stora kaj. På Bellmans tid låg skeppen tätt här, och längs kajen fanns Roddartrappan, där roddarmadammerna rodde folk över till Djurgården. [pause] I epistel trettiotre trängs Movitz vid Roddartrappan, kliver i en båt, och när den lägger ut sjunger han farväl till staden: Stolta stad! [pause] Gränderna bakom dig finns också i visorna. Brudarna från Skottgränd, och krogen Amsterdam i Stora Hoparegränd. Och Bellman själv hade några år en tjänst i tullen, från sjuttonhundrasextiosju. [pause] Gå nu norrut längs kajen. Snart lägger en båt ut.`],

  // Slottsbacken: Stora Bollhuset
  bollhuset: ['elsa', `Du går nu uppför Slottsbacken. Här, på backens södra sida, stod Stora Bollhuset. Det byggdes en gång för bollspel, men blev hovets teater. Gustav den tredje älskade teater, och här sattes också Bellmans egna små pjäser upp, bland annat Wärdshuset, sjuttonhundraåttiosju. Huset revs sjuttonhundranittiotre. [pause] Fortsätt upp mot slottet, och gå in på Yttre borggården, den halvrunda gården på slottets västra sida. Kungen väntar.`],

  // Yttre borggården: the king (then Fjäriln vingad)
  kungen: ['kungen', `[grandly] Välkommen till mitt slott. Jag är Gustav, Sveriges konung. [pause] Bellman? Min skald! Sjuttonhundrasjuttiotvå, den sommardag då jag tog makten tillbaka från ständerna, sjöng man hans Gustafs skål på gatorna. [pause] Jag gav honom en pension, och sedan en tjänst som sekreterare vid Nummerlotteriet. Tusen daler om året, och nästan inget arbete. [amused] Det passade honom. [pause] Men lyssna nu. En av hans vackraste sånger handlar om mitt Haga, om våren där. Musik!`],

  // Yttre borggården: the end of Bellman's luck
  slottet: ['elsa', `Gustav den tredje sköts på en maskeradbal på Operan i mars sjuttonhundranittiotvå, och dog två veckor senare. Han ligger begravd i Riddarholmskyrkan, några hundra meter härifrån. Bellman hade förlorat sin beskyddare. [pause] Två år senare satt Bellman själv här på slottet, i arresten i högvaktsflygeln, den norra av de två böjda flyglarna. Han var bysatt för en skuld, och satt här i omkring tio veckor, våren sjuttonhundranittiofyra. I cellen började han skriva sin levnadsbeskrivning. [pause] Gå fram mot flygeln, och stå alldeles stilla en stund. Kanske hör du honom.`],

  // The cell: stand still to hear him
  cellen: ['bellman', `[whispering, tired] Jag är en herre av mycket liten djupsinnighet … [pause] Så får det börja. Det är ändå sant. [quiet laugh, coughs] Tio veckor här inne. Kungen är död, och vännerna har fullt upp med sitt. [pause] Men pennan har de inte tagit ifrån mig. Och visorna … dem kan ingen bysätta. [whispers] Gå nu. Ut i staden. Och nynna lite för min räkning.`],

  // Bellman's guided walk down Storkyrkobrinken (path stops)
  bp_start: ['bellman', `[cheerfully] Där är du ju! Kom, följ med mig, så visar jag vägen. Jag går före, och blir du efter, så väntar jag. [pause] Ser du tornet? Storkyrkans torn. Där uppe skötte Fredman urverket, den riktige Fredman, i många år. Och där satt tornväktaren och blåste i sin lur när det brann. Jeppe, blås i tornet, blås! skrev jag. [pause] Kom nu, ner mot Västerlånggatan.`],
  bp_kolmatar_a: ['bellman', `[lower] Här uppe till höger, längs Västerlånggatan, ligger Kolmätargränd. Smal och smutsig, full med grus, som jag skrev. På min tid gick den ända fram mot rådhuset, och vid gränden låg krogen Wismar. [pause] En natt brann det i Movitz kvarter, där i gränden. Trumman slogs, klockan klämtade, och Movitz stod i sin usla koja och tittade ut.`],
  bp_kolmatar_b: ['bellman', `[warmly] Nu lämnar jag dig en stund. Gå vidare mot Riddarhustorget. Där väntar Fredman igen. Han har aldrig kunnat sitta still.`],

  // Riddarhustorget: drunk Fredman sways along (then two ways on)
  fredman_torget: ['fredman', `[slurred, cheerful] Du igen! Vänta, jag följer med en bit. [hiccups] [pause] Ser du det stora huset där borta? Riddarhuset. Och mitt emot, på hörnet, där låg min verkstad. Där satt jag med luppen och fjädrarna och de små, små kugghjulen. [sighs] Och där, med det höga taket, rådhuset. [pause] Nu ska du välja, min vän. Ulla Winblad har man sett nere i Yxsmedsgränd. Ta Stora Nygatan, rakt fram. Och korpral Mollberg har gått till krogen Rostock på Västerlånggatan. Tillbaka uppför brinken, och sedan till höger. [pause] Men du hinner bara med en av dem. Välj! [hiccups] Jag … jag sätter mig här en stund.`],

  // Yxsmedsgränd: Ulla Winblad (then epistle 28)
  ulla: ['ulla', `[laughing] Nämen, se där, en främling i Yxsmedsgränd! Jag är Ulla Winblad. Ja, i Bellmans visor i alla fall. [pause] Han kallade mig nymf och gudinna. I verkligheten hette jag Maria Kristina Kiellström, och jag var silkesrederska. Jag vindade silke. [pause] En gång blev jag gripen för att jag gick klädd i siden, fast sådana som jag inte fick det. Men jag blev frikänd! Och folk har sagt mycket om mig genom åren, men lättfärdig var jag inte, det har forskarna visat. [pause] Hör nu hur Bellman sjunger om mig, just i den här gränden. Och se dig för när du går härifrån. Det brukar gå två gubbar efter mig, med långa svärd.`],
  svarden: ['vakt', `[shouting] Stå! Vem där?! [pause] [grumbling] Jaså. Ingen Ulla. Gå vidare, gå vidare.`],

  // Västerlånggatan: Corporal Mollberg (then epistle 45)
  mollberg: ['mollberg', `[groaning, annoyed] Aj, aj … Titta inte på mig. [pause] Korpral Mollberg, det är jag. Jag kom hit till Rostock med min harpa, och bäst jag spelade, pling plingeli plång, så kom en skoflickare, hjulbent och lång, och högg mig på truten. [spits] Helt utan anledning! [pause] Och Bellman skrev en visa om det, så nu skrattar hela stan. [grumbling] Rostock låg här på Västerlånggatan, säger de. Andra säger att det var en helt annan krog. Själv minns jag inte så noga. [pause] Lyssna då. Men skratta inte.`],

  // Solgränd: Fredman's farewell (then epistle 79)
  solgrand: ['bellman', `[softly] Det här är Solgränd. Här höll Mor Maja Myra till, en av krogmadammerna. [pause] Sjuttonhundraåttiofem lät jag Fredman ta farväl av krogmatronorna här i Solgränden vid Stortorget. Det blev hans sista visa. Färjkarlen Charon tutar i luren, och Fredman ska över floden. [pause] Lyssna.`],

  // Stortorget: the Academy, the last years
  stortorget: ['elsa', `Du står på Stortorget. Huset med det höga tornet är Börshuset, invigt av Gustav den tredje sjuttonhundrasjuttiosex. Här höll Svenska Akademien sina högtider. Akademien grundades sjuttonhundraåttiosex, men Bellman blev aldrig ledamot. [pause] Poeten Kellgren hade gjort narr av honom i en dikt sjuttonhundrasjuttioåtta. Men tolv år senare skrev samme Kellgren förordet till Fredmans epistlar. Och Akademien gav Bellman femtio riksdaler för epistlarna. [pause] Bellman dog av lungsot den elfte februari sjuttonhundranittiofem, i ett hus nära nuvarande Centralen, och begravdes på Klara kyrkogård utan gravsten. Stenen som står där i dag satte Akademien upp artonhundrafemtioett. [pause] Gå nu ner till Österlånggatan, till Den Gyldene Freden. Där slutar vi.`],

  // On the way to Freden: Bellman's codas (one per choice)
  coda_ulla: ['bellman', `[warmly] Du träffade Ulla, ser jag. Då förstår du varför jag skrev så många visor om henne. [pause] Gå nu fram till Freden. Jag kommer efter, i alla fall i sången.`],
  coda_mollberg: ['bellman', `[laughing] Du träffade Mollberg! Stackars karl. Han får alltid stryk i mina visor, men han kommer alltid tillbaka. [pause] Gå nu fram till Freden. Där sjunger de.`],

  // Den Gyldene Freden: the finale (also in English; then Gubben Noak)
  final_sv: ['elsa', `Här är Den Gyldene Freden. Krogen har legat här, på Österlånggatan femtioett, sedan sjuttonhundratjugotvå. [pause] Man brukar säga att Bellman satt här. Men i hans visor nämns Freden inte en enda gång, och det finns inget som visar att han var stamgäst. Kopplingen kom senare. I början av nittonhundratalet började sällskapet Bellmans minne träffas här, nittonhundranitton köpte konstnären Anders Zorn huset, och i dag ägs det av Svenska Akademien. Evert Taube hade sitt stambord här. [pause] Så Bellman själv kanske aldrig satt därinne. Men hans visor har sjungits här i över hundra år. [pause] Tack för att du gick med mig i Bellmans fotspår. [warmly] Lyssna. Därinne har de börjat sjunga.`],
  final_en: ['elsa', `This is Den Gyldene Freden, the Golden Peace. The tavern has been here, at Österlånggatan fifty-one, since seventeen twenty-two. [pause] People like to say that Bellman drank here. But his songs never mention it, and nothing shows he was a regular. The link came later. In the early nineteen hundreds the Bellman society began meeting here, in nineteen nineteen the painter Anders Zorn bought the house, and today it belongs to the Swedish Academy. The singer Evert Taube had his own table here. [pause] So Bellman himself may never have sat inside. But his songs have been sung here for more than a hundred years. [pause] Thank you for walking with me in Bellman's footsteps. [warmly] Listen. Inside, they've started singing.`],
};

// --- Songs (ElevenLabs music): Bellman's own words (1790/1791), new melodies ----------------
// `styles` apply to the whole song; `lines` are sung in order over `seconds`, after an intro.
const PERIOD = ['18th-century Swedish visa', 'period instruments', 'acoustic', 'sung in Swedish'];
const NOT_MODERN = ['drums', 'synth', 'electronic', 'pop', 'rock', 'autotune', 'modern production'];
export const SONGS = {
  ep23: {
    styles: [...PERIOD, 'solo hoarse male baritone', 'cittern and lute', 'lament', 'rubato', 'intimate'],
    intro: 6, seconds: 52, outro: 5,
    lines: ['Ack du min moder, säg vem dig sände', 'just till min faders säng!', 'Du första gnistan till mitt liv upptände;', 'ack jag arma dräng!',
      'Blott för din låga', 'bär jag min plåga,', 'vandrar trött min stig.', 'Du låg och skalka;', 'när du dig svalka,', 'brann mitt blod i dig.',
      'Du bort haft lås och bom', 'för din jungfrudom.'],
  },
  ep5: {
    styles: [...PERIOD, 'rowdy male tavern chorus', 'fiddle and cittern', 'stomping', 'drinking song', 'cheerful', 'lively tempo'],
    intro: 4, seconds: 44, outro: 4,
    lines: ['Käre bröder, så låtom oss supa i frid,', 'i denna här världenes ondsko och strid:', 'Låt oss streta,', 'arbeta,', 'stampa,', 'trampa,', 'druvorna pressa, ty än är det tid.',
      'De Ölefeser är stridbare män,', 'de Gutårinter hovera, ja men,', 'bliva besatta', 'och skratta', 'och supa', 'och stupa', 'emellan buteljerna sen.'],
  },
  ep33: {
    styles: [...PERIOD, 'joyful male baritone', 'cittern and natural horn', 'barcarolle', 'flowing', 'outdoors on the water'],
    intro: 5, seconds: 40, outro: 6,
    lines: ['Stolta stad!', 'Jag nu glad', 'förglömmer ditt prål,', 'ditt buller, larm och skrål,', 'dina slott och torn.', 'Movitz blås i ditt horn!',
      'Böljan slår,', 'båten går,', 'bland jakter och skutor Spanjefararn står.', 'Segelstinn', 'går snart in', 'i Cadix och Dublin.'],
  },
  haga: {
    styles: [...PERIOD, 'courtly', 'clear lyric tenor', 'harpsichord and flute', 'graceful minuet', 'spring', 'elegant'],
    intro: 6, seconds: 40, outro: 6,
    lines: ['Fjäriln vingad syns på Haga', 'mellan dimmors frost och dun,', 'sig sitt gröna skjul tillaga', 'och i blomman sin paulun;',
      'minsta kräk i kärr och syra,', 'nyss av solens värma väckt,', 'till en ny högtidlig yra', 'eldas vid zefirens fläkt.'],
  },
  ep34: {
    styles: [...PERIOD, 'male baritone with clear diction', 'cittern and viola da gamba', 'moderate tempo', 'tense', 'dramatic storytelling'],
    intro: 4, seconds: 38, outro: 4,
    lines: ['Ack vad för en usel koja!', 'Spräckta rutor, brutna lås!', 'Tuppen gal en sträv hoboja;', 'trumman hörs i gränden slås.',
      'Wer da! Wer da! Larm på gatan.', 'Jeppe blås i tornet, blås.', 'Som en gås', 'kacklar den satan.', 'Klockan klämtar, vatten fås.'],
  },
  ep28: {
    styles: [...PERIOD, 'playful male baritone', 'lute and violin', 'teasing', 'light dance rhythm'],
    intro: 5, seconds: 36, outro: 5,
    lines: ['I går såg jag ditt barn, min Fröja,', 'i Yxsmeds gränd,', 'klädd i en svart garnerad tröja,', 'så snörd och spänd;',
      'en kullrig vidd av många stubbar,', 'bjäfs och granlåt och flärd.', 'Men i dess fjät såg jag två gubbar', 'med långa svärd.'],
  },
  ep45: {
    styles: [...PERIOD, 'comic male baritone', 'harp and cittern', 'bouncy', 'humorous'],
    intro: 4, seconds: 44, outro: 4,
    lines: ['Tjenare Mollberg, hur är det fatt?', 'Var är din harpa? Var är din hatt?', 'Ack! hur din läpp är kluven och stor!', 'Var har du varit? Svara min bror.',
      'Till Rostock, min far,', 'min harpa jag bar;', 'där börjas krakel', 'om mig och mitt spel;', 'och bäst jag spelte, pling plingeli plång,',
      'kom en skoflickare hjulbent och lång,', 'högg mig på truten. Pling plingeli plång.'],
  },
  ep79: {
    styles: [...PERIOD, 'solemn male baritone', 'cittern and viola da gamba', 'slow', 'dark', 'farewell', 'stormy sea imagery'],
    intro: 6, seconds: 60, outro: 6,
    lines: ['Charon i luren tutar,', 'stormarna börja vina,', 'trossar och tåg och klutar', 'lossna nu till slut;', 'månan sin rundel slutar,', 'stjärnorna sorgligt skina,',
      'till sin förvandling lutar', 'snart min livsminut;', 'snart nu mitt timglas utrinner,', 'Charon ror allt vad han hinner,', 'vattnet vid åran', 'porlar i fåran,',
      'och på det blanka', 'svävar en planka,', 'kolsvarta likpaulunen gungar floden fram,', 'vid rök och damm', 'och gastars tjut.'],
  },
  noak: {
    styles: [...PERIOD, 'jolly mixed tavern chorus', 'fiddle and accordion-free folk band', 'clapping', 'singalong', 'warm', 'celebration'],
    intro: 4, seconds: 40, outro: 5,
    lines: ['Gubben Noak, Gubben Noak', 'var en hedersman.', 'När han gick ur arken', 'planterade han på marken', 'mycket vin, ja mycket vin, ja,', 'detta gjorde han.',
      'Gubben Noak, Gubben Noak', 'var en hedersman.', 'När han gick ur arken', 'planterade han på marken', 'mycket vin, ja mycket vin, ja,', 'detta gjorde han.'],
  },
};
export const SONG_GLOBAL_NEGATIVE = NOT_MODERN;

// --- Sound effects (ElevenLabs sound generation): [prompt, seconds, loop] --------------------
export const SFX = {
  harbour: ['Calm harbour ambience by an old stone quay in a city: water lapping against granite, wooden rowing boats knocking together, ropes creaking, gentle wind, faint gulls far away, no voices, no music, no engines', 22, true],
  tavern: ['Interior of a crowded 18th-century tavern: many people murmuring and chatting indistinctly, pewter tankards clinking, wooden chairs scraping, occasional laughter, a fire crackling, no music, no clear words', 22, true],
  tavern_freden: ['Cosy old cellar tavern interior: low murmur of guests talking indistinctly, glasses clinking, cutlery on plates, wooden floor creaking, warm, no music, no clear words', 22, true],
  gulls: ['Herring gulls calling and crying overhead above a harbour, wings flapping, birds circling, no other sounds', 20, true],
  jackdaws: ['A flock of jackdaws calling and chattering as they circle around a tall church tower, wings flapping, no other sounds', 20, true],
  bells: ['Large bronze church bells ringing in a tall stone cathedral tower in an old city, a slow heavy peal of several bells, rich and resonant, heard from the street below', 22, false],
  steps: ['A man in heeled shoes walking briskly on cobblestones with a wooden walking cane tapping in rhythm, humming a cheerful little melody now and then, steady walking pace, no music', 15, true],
  oars: ['A wooden rowing boat pulling away across calm water: oars creaking in the rowlocks, steady splashing strokes, water gurgling along the hull, no voices, no engine', 20, true],
  fire: ['A night fire alarm in an 18th-century town lane: fire crackling, a drum being beaten urgently, a church bell clanging the alarm, distant shouting, buckets of water splashing, no music', 14, false],
  swords: ['Two steel swords drawn quickly from their scabbards with a sharp metallic ring, heavy boots stamping once on cobblestones', 2, false],
  harp: ['A single bright harp glissando followed by a few plucked notes', 3, false],
  fiddle: ['A short lively folk dance phrase played on a solo fiddle, cheerful, ends cleanly', 4, false],
  snore: ['A drunk old man snoring and grunting in his sleep, then waking with a groan, outdoors at night', 5, false],
  quill: ['A quill pen scratching on paper in a quiet stone cell, a chain rattling softly, a single cough, stillness', 8, false],
};

// --- Final clips: a voice line, a song, an sfx, or a mix of layers (dB relative to unity) ----
// Every clip is loudness-normalised after mixing: speech -16 LUFS, songs -17, effects and beds lower.
export const CLIPS = {
  welcome: { voice: 'welcome_sv' },
  welcome_en: { voice: 'welcome_en' },
  banken: { voice: 'banken' },
  fredman_kryp: { mix: [{ sfx: 'snore', db: -3 }, { voice: 'fredman_kryp', at: 4.5 }, { song: 'ep23', at: '+0.8' }] },
  osterlang: { voice: 'osterlang' },
  gaffel: { voice: 'gaffel' },
  terranova: { song: 'ep5', lufs: 'music' },
  rodd: { voice: 'rodd' },
  bat: { mix: [{ sfx: 'oars', db: -6 }, { song: 'ep33', at: 1.5 }], lufs: 'music' },
  bollhuset: { voice: 'bollhuset' },
  kungen: { mix: [{ voice: 'kungen' }, { song: 'haga', at: '+0.6' }] },
  slottet: { voice: 'slottet' },
  cellen: { mix: [{ sfx: 'quill', db: -8 }, { voice: 'cellen', at: 1.5 }] },
  bp_start: { voice: 'bp_start' },
  bp_kolmatar: { mix: [{ voice: 'bp_kolmatar_a' }, { sfx: 'fire', at: '+0.3', db: -8 }, { song: 'ep34', at: '+0', db: -1 }, { voice: 'bp_kolmatar_b', at: '+0.8' }] },
  fredman_torget: { voice: 'fredman_torget' },
  fiddle: { sfx: 'fiddle' },
  harp: { sfx: 'harp' },
  ulla: { mix: [{ voice: 'ulla' }, { song: 'ep28', at: '+0.8' }] },
  svarden: { mix: [{ sfx: 'swords' }, { voice: 'svarden', at: 0.6 }], tail: 0.8 },
  mollberg: { mix: [{ voice: 'mollberg' }, { song: 'ep45', at: '+0.8' }] },
  solgrand: { mix: [{ voice: 'solgrand' }, { song: 'ep79', at: '+0.8' }] },
  stortorget: { voice: 'stortorget' },
  coda_ulla: { voice: 'coda_ulla' },
  coda_mollberg: { voice: 'coda_mollberg' },
  final: { mix: [{ voice: 'final_sv' }, { song: 'noak', at: '+1', db: -2 }] },
  final_en: { mix: [{ voice: 'final_en' }, { song: 'noak', at: '+1', db: -2 }] },
  steps: { sfx: 'steps', bed: true },
  gulls: { sfx: 'gulls', bed: true },
  jackdaws: { sfx: 'jackdaws', bed: true },
  bells: { sfx: 'bells' },
  harbour: { sfx: 'harbour', bed: true },
  tavern: { sfx: 'tavern', bed: true },
  tavern_freden: { sfx: 'tavern_freden', bed: true },
};

// --- Geometry (placed on OpenStreetMap) --------------------------------------------------------
const P = {
  welcome: { lat: 59.32266, lng: 18.07146 }, // Kornhamnstorg, looking across to Södermalm
  bank: { lat: 59.32271, lng: 18.0735 }, // Järntorget, in front of Södra Bankohuset
  krypIn: { lat: 59.32299, lng: 18.07347 }, // the mouth of Österlånggatan, opposite the bank
  osterlang: { lat: 59.32351, lng: 18.07371 }, // Österlånggatan, by Packhusgränd
  gaffel: { lat: 59.32402, lng: 18.07377 }, // Österlånggatan × Pelikansgränd
  terraNova: { lat: 59.324, lng: 18.07468 }, // Gaffelgränd × Lilla Hoparegränd
  rodd: { lat: 59.32458, lng: 18.07551 }, // Skeppsbron, at Stora Hoparegränd
  gulls: { lat: 59.3247, lng: 18.0766 }, // over the water off Skeppsbron
  bollhuset: { lat: 59.32597, lng: 18.07297 }, // Slottsbacken, south side
  king: { lat: 59.32665, lng: 18.07039 }, // Yttre borggården, by the palace's west front
  slottet: { lat: 59.32637, lng: 18.06991 }, // Yttre borggården, west part
  cell: { lat: 59.32655, lng: 18.06985 }, // by the northern curved wing (högvaktsflygeln)
  tower: { lat: 59.32583, lng: 18.06996 }, // Storkyrkan's tower
  fredmanTorget: { lat: 59.32575, lng: 18.06744 }, // Storkyrkobrinken, at Riddarhustorget
  pickUlla: { lat: 59.32519, lng: 18.06765 }, // Stora Nygatan
  pickMollberg: { lat: 59.32552, lng: 18.06897 }, // Västerlånggatan, south of Storkyrkobrinken
  ulla: { lat: 59.32462, lng: 18.06885 }, // Yxsmedsgränd, west part
  swords: { lat: 59.32478, lng: 18.06925 }, // Yxsmedsgränd, east part
  rostock: { lat: 59.32454, lng: 18.06991 }, // Västerlånggatan 45 (the traditional site)
  solgrand: { lat: 59.32495, lng: 18.07007 }, // Solgränd, at Prästgatan
  stortorget: { lat: 59.32511, lng: 18.07082 }, // Stortorget, in front of Börshuset
  coda: { lat: 59.32314, lng: 18.07307 }, // Prästgatan, just before Österlånggatan
  freden: { lat: 59.32316, lng: 18.07378 }, // Österlånggatan 51, Den Gyldene Freden
};

// Bellman leads the way: from Storkyrkan's tower down Storkyrkobrinken to Västerlånggatan.
// Stops (pause and talk) on vertices 0 and 2; he ends at the corner.
const BELLMAN_PATH = [
  { lat: 59.32602, lng: 18.06996 }, // Storkyrkobrinken, below the tower
  { lat: 59.3258, lng: 18.06943 },
  { lat: 59.32576, lng: 18.06886 }, // Storkyrkobrinken × Västerlånggatan
];

// Movitz rows off from the quay at Skeppsbron towards Djurgården, singing. It waits at the quay
// until you come within 65 m (on Skeppsbron, just north of the rowers' stairs stop).
const BOAT_PATH = [
  { lat: 59.3249, lng: 18.0767 },
  { lat: 59.32475, lng: 18.078 },
  { lat: 59.3245, lng: 18.0795 },
  { lat: 59.3242, lng: 18.081 },
];

export { ROUTE } from './route.mjs';

// --- Points (order matters: the first is the course start for start-wayfinding) ------------
const once = { loop: false, stopAfter: true, reload: false };
const looped = { loop: true, stopAfter: false, reload: false };

/** `dur(clip)` = the rendered clip's length in seconds (used for stop dwell times). */
export function points(dur) {
  const dwell = (clip) => Math.ceil(dur(clip)) + 1;
  return [
    {
      id: 'bf-valkommen', name: 'Välkommen', type: 'static', center: P.welcome, radius: 20, playback: once,
      next: ['bf-banken'], audio: { clip: 'welcome', variants: [{ lang: 'en', clip: 'welcome_en' }] },
      facts: 'Bellman föddes 4 februari 1740 i Stora Daurerska huset på Södermalm (Maria Magdalena församling). Rundans figurer talar fritt diktade repliker; platser, år och visornas texter är riktiga. Visorna sjungs till nya melodier.',
    },
    {
      id: 'bf-banken', name: 'Bellman vid banken', type: 'static', center: P.bank, radius: 16, facing: 290, spread: 220,
      playback: once, next: ['bf-fredman'], audio: { clip: 'banken' },
      facts: 'Riksens ständers bank låg i Södra Bankohuset vid Järntorget 1680–1905. Bellman provtjänstgjorde från december 1757 och blev oavlönad extra ordinarie 1759; han lämnade banken 1763. Samma år flydde han enligt de flesta biografer till Norge för sina skulder (omstritt).',
    },
    {
      id: 'bf-fredman', name: 'Fredman vid Kryp-In', type: 'static', center: P.krypIn, radius: 12, height: 0.3,
      setsFlags: ['FREDMAN'], playback: once, next: ['bf-osterlang'], audio: { clip: 'fredman_kryp' },
      facts: 'Epistel 23, "Ack du min moder", utspelar sig enligt underrubriken "då Fredman låg vid krogen Kryp-In, gent emot banco-huset, en sommarnatt år 1768". Var krogen låg exakt är osäkert, men den låg mitt emot banken.',
    },
    {
      id: 'bf-osterlang', name: 'Den verklige Fredman', type: 'static', center: P.osterlang, radius: 14, playback: once,
      next: ['bf-gaffel'], audio: { clip: 'osterlang' },
      facts: 'Jean Fredman var urmakare och skötte Storkyrkans tornur till 1752 och Riddarholmskyrkans till 1757. Han dog 9 maj 1767 (SBL). Om Bellmans förhållande till den verklige Fredman vet man inget. Fredmans epistlar (82 epistlar) kom 1790, Fredmans sånger 1791.',
    },
    {
      id: 'bf-gaffel', name: 'Gaffelgränd', type: 'static', center: P.gaffel, radius: 12, playback: once,
      next: ['bf-terranova'], audio: { clip: 'gaffel' },
      facts: 'Epistel 5 är tillägnad "de trogne bröder på Terra Nova i Gaffelgränden", epistel 18 "gubbarna på Terra Nova i Gaffelgränden vid Skeppsbron". Krogen låg i samma kvarter som sjömanshuset och drevs 1775–1788 av Anna Stina Liskou.',
    },
    {
      id: 'bf-terranova', name: 'Bröderna på Terra Nova', type: 'static', center: P.terraNova, radius: 22, volume: 0.9,
      playback: { ...looped, loopGapSec: 20 }, next: ['bf-rodd'], audio: { clip: 'terranova' },
      facts: 'Epistel 5, "Käre bröder, så låtom oss supa i frid", sjungen av krogens gäster. Står i zonen Terra Nova (rumsklang, krogsorl), så utanför gränden hörs den dämpad.',
    },
    {
      id: 'bf-rodd', name: 'Roddartrappan', type: 'static', center: P.rodd, radius: 15, playback: once,
      next: ['bf-movitz'], audio: { clip: 'rodd' },
      facts: 'Epistel 33 börjar "Was ist das? Ge rum vid Roddar-trappan" och slutar på Djurgården. Skottgränd nämns i epistel 64, krogen Amsterdam i Stora Hoparegränd i epistel 78. Bellman tjänstgjorde i Generaltulldirektionen från augusti 1767. Roddartrappans exakta läge är osäkert.',
    },
    {
      id: 'bf-movitz', name: 'Movitz ror till Djurgården', type: 'path_triggered', path: BOAT_PATH, triggerRadius: 100,
      speed: 2.2, endBehavior: 'stop', playback: once, next: ['bf-bollhuset'], audio: { clip: 'bat' },
      facts: 'Epistel 33, "Stolta stad!", sjungen från en roddbåt som lägger ut från kajen och ror österut mot Djurgården.',
    },
    {
      id: 'bf-masarna', name: 'Måsar över Strömmen', type: 'static_circling', center: P.gulls, circleRadius: 18,
      speed: 3.5, radius: 80, height: 15, volume: 0.5, playback: looped, audio: { clip: 'gulls' },
      facts: 'Måsar som cirklar femton meter upp över vattnet utanför Skeppsbron.',
    },
    {
      id: 'bf-bollhuset', name: 'Stora Bollhuset', type: 'static', center: P.bollhuset, radius: 14, playback: once,
      next: ['bf-kungen'], audio: { clip: 'bollhuset' },
      facts: 'Stora Bollhuset på Slottsbackens södra sida var hovets teater tills det revs 1793. Bellmans divertissement Wärdshuset (1787) spelades där.',
    },
    {
      id: 'bf-kungen', name: 'Kungen', type: 'static', center: P.king, radius: 25, facing: 250, spread: 200,
      setsFlags: ['KUNGEN'], playback: once, next: ['bf-slottet'], audio: { clip: 'kungen' },
      facts: '"Gustafs skål" blev statskuppens sång 19 augusti 1772. Bellman fick 1775 en kunglig pension och blev 1776 sekreterare vid Nummerlotteriet med 1 000 daler silvermynt om året. Sången är Fredmans sång 64, "Haga" (Fjäriln vingad).',
    },
    {
      id: 'bf-slottet', name: 'Arresten', type: 'static', center: P.slottet, radius: 14, playback: once,
      next: ['bf-bellman'], audio: { clip: 'slottet' },
      facts: 'Gustav III sköts på Operan 16 mars 1792, dog 29 mars och är begravd i Riddarholmskyrkan. Våren 1794 (ca april till mitten av juni) satt Bellman bysatt för en privat skuld i arresten i slottets högvaktsflygel och började där sin Levernesbeskrivning.',
    },
    {
      id: 'bf-cellen', name: 'Bellman i cellen', type: 'static', center: P.cell, radius: 10, height: 3, stillSec: 5,
      fleeOnMove: true, hidden: true, requiresFlags: ['KUNGEN'], playback: once, audio: { clip: 'cellen' },
      facts: 'Dolt ljud som bara hörs om du står stilla i fem sekunder nära flygeln. Första raden är Bellmans egen, ur Levernesbeskrivningen 1794: "Jag är en herre av mycket liten djupsinnighet."',
    },
    {
      id: 'bf-klockorna', name: 'Storkyrkans klockor', type: 'static', center: P.tower, radius: 160, height: 45,
      volume: 0.5, playback: { ...looped, loopGapSec: 100 },
      audio: { clip: 'bells' },
      facts: 'Klockor 45 meter upp i tornet, i en slinga med 100 sekunders paus. Storkyrkans torn kallas "Niclas torn" i epistel 34.',
    },
    {
      id: 'bf-kajorna', name: 'Kajorna kring tornet', type: 'static_circling', center: P.tower, circleRadius: 12,
      speed: 4, radius: 70, height: 40, volume: 0.5, sync: 'global', startAt: Date.parse('2026-12-01T00:00:00Z'), playback: looped, audio: { clip: 'jackdaws' },
      facts: 'Kajor som cirklar runt Storkyrkans torn.',
    },
    {
      id: 'bf-bellman', name: 'Bellman visar vägen', type: 'path', path: BELLMAN_PATH, speed: 1.1, radius: 20,
      endBehavior: 'stop', waitForListener: true, waitRadius: 25, showWayfinding: true, volume: 0.9, playback: looped,
      requiresFlags: ['KUNGEN'],
      next: ['bf-fredman-torget'], audio: { clip: 'steps' },
      stops: [
        { index: 0, clip: 'bp_start' },
        { index: 2, clip: 'bp_kolmatar' },
      ].map((s) => ({ index: s.index, dwellSec: dwell(s.clip), clip: s.clip })),
      facts: 'Fredman skötte Storkyrkans tornur till 1752. Epistel 34 heter "Til Movitz, när elden var lös i hans Qvarter uti Kolmätar-gränden"; krogen Wismar låg i gränden. Kolmätargränd gick förr fram till Myntgatan, så att rådhustaket (Bondeska palatset) syntes vid änden; den kortades på 1940-talet.',
    },
    {
      id: 'bf-fredman-torget', name: 'Fredman vid Riddarhustorget', type: 'follow_user', mode: 'sideToSide',
      center: P.fredmanTorget, initialRadius: 10, followRadius: 2, followSpeed: 0.6, volume: 0.95,
      requiresFlags: ['FREDMAN'], playback: once, next: ['bf-val-ulla', 'bf-val-mollberg'], audio: { clip: 'fredman_torget' },
      facts: 'Fredmans verkstad låg i huset mitt emot Riddarhuset, i dag Ryningska palatset (SBL). Bondeska palatset vid Riddarhustorget var stadens rådhus 1731–1915.',
    },
    {
      id: 'bf-val-ulla', name: 'Ullas väg', type: 'static', center: P.pickUlla, radius: 10, flagGroup: 'vagval',
      setsFlags: ['ULLA'], playback: once, next: ['bf-ulla'], audio: { clip: 'fiddle' },
      facts: 'Vägval: den första av de två vägarna du går in på sätter sin flagga och låser den andra.',
    },
    {
      id: 'bf-val-mollberg', name: 'Mollbergs väg', type: 'static', center: P.pickMollberg, radius: 10, flagGroup: 'vagval',
      setsFlags: ['MOLLBERG'], playback: once, next: ['bf-mollberg'], audio: { clip: 'harp' },
      facts: 'Vägval: den första av de två vägarna du går in på sätter sin flagga och låser den andra.',
    },
    {
      id: 'bf-ulla', name: 'Ulla Winblad', type: 'static', center: P.ulla, radius: 12, requiresFlags: ['ULLA'],
      playback: once, next: ['bf-solgrand'], audio: { clip: 'ulla' },
      facts: 'Epistel 28 börjar "I går såg jag ditt barn, min Fröja, i Yxsmeds gränd". Förebilden Maria Kristina Kiellström var silkesrederska, greps 1767 för att ha burit siden och frikändes; August Gynther visade att hon aldrig var prostituerad (SKBL).',
    },
    {
      id: 'bf-svarden', name: 'Två gubbar med svärd', type: 'static', center: P.swords, radius: 14, triggerRadius: 6,
      hidden: true, requiresFlags: ['ULLA'], playback: once, audio: { clip: 'svarden' },
      facts: 'Skrämselljud (tyst tills du är inom 6 m) och dolt. Epistel 28: "Men i dess fjät såg jag två gubbar med långa svärd."',
    },
    {
      id: 'bf-mollberg', name: 'Korpral Mollberg', type: 'static', center: P.rostock, radius: 12, requiresFlags: ['MOLLBERG'],
      playback: once, next: ['bf-solgrand'], audio: { clip: 'mollberg' },
      facts: 'Epistel 45 handlar om Mollberg som "led oskyldigt på Krogen Rostock". Traditionen placerar Rostock på Västerlånggatan 45, men det är omstritt.',
    },
    {
      id: 'bf-solgrand', name: 'Solgränd', type: 'static', center: P.solgrand, radius: 12, playback: once,
      next: ['bf-stortorget'], audio: { clip: 'solgrand' },
      facts: 'Epistel 79, "Charon i luren tutar", har underrubriken "Afsked til Matronorna, synnerligen til Mor Maja Myra i Solgränden vid Stortorget, anno 1785". Fredman dör i den.',
    },
    {
      id: 'bf-stortorget', name: 'Stortorget', type: 'static', center: P.stortorget, radius: 14, setsFlags: ['STORTORGET'],
      playback: once, next: ['bf-coda-ulla', 'bf-coda-mollberg'], audio: { clip: 'stortorget' },
      facts: 'Börshuset invigdes 1776 och blev Svenska Akademiens högtidssal; Akademien grundades 1786. Bellman blev aldrig ledamot men fick 50 riksdaler av Akademien för epistlarna 1791. Kellgren angrep honom 1778 men skrev förordet till epistlarna 1790. Bellman dog av lungsot 11 februari 1795 i Klara församling och begravdes på Klara kyrkogård; Akademien reste minnesstenen 1851.',
    },
    {
      id: 'bf-coda-ulla', name: 'Bellman efter Ulla', type: 'static', center: P.coda, radius: 12,
      requiresFlags: ['ULLA', 'STORTORGET'], playback: once, next: ['bf-final'], audio: { clip: 'coda_ulla' },
      facts: 'Kräver flaggan från vägvalet (ULLA) och Stortorget.',
    },
    {
      id: 'bf-coda-mollberg', name: 'Bellman efter Mollberg', type: 'static', center: P.coda, radius: 12,
      requiresFlags: ['MOLLBERG', 'STORTORGET'], playback: once, next: ['bf-final'], audio: { clip: 'coda_mollberg' },
      facts: 'Kräver flaggan från vägvalet (MOLLBERG) och Stortorget.',
    },
    {
      id: 'bf-final', name: 'Den Gyldene Freden', type: 'static', center: P.freden, radius: 14, requiresFlags: ['STORTORGET'],
      playback: once, audio: { clip: 'final', variants: [{ lang: 'en', clip: 'final_en' }] },
      facts: 'Den Gyldene Freden har legat på Österlånggatan 51 sedan 1722. Freden nämns inte i Bellmans visor och det finns inget belägg för att han var stamgäst. Sällskapet Bellmans Minne möttes här från omkring 1906; Anders Zorn köpte huset 1919 och Svenska Akademien äger det. Evert Taube hade stambord här. Avslutas med Fredmans sång 35, Gubben Noak. Kräver flaggan STORTORGET, så den hörs inte när du går förbi i början.',
    },
  ];
}

// --- Acoustic zones (later zones win where they overlap) -------------------------------------
export function zones() {
  return [
    {
      name: 'Skeppsbron', reverb: 'outdoor', wet: 0.12, ambience: 'harbour', ambienceVolume: 0.4,
      polygon: [[59.3239, 18.0751], [59.3262, 18.07575], [59.3262, 18.078], [59.3239, 18.0776]],
    },
    {
      name: 'Terra Nova', reverb: 'room', wet: 0.45, ambience: 'tavern', ambienceVolume: 0.45,
      polygon: [[59.32408, 18.0745], [59.32408, 18.07502], [59.32391, 18.07502], [59.32391, 18.0745]],
    },
    {
      name: 'Den Gyldene Freden', reverb: 'room', wet: 0.35, ambience: 'tavern_freden', ambienceVolume: 0.35,
      polygon: [[59.32325, 18.07355], [59.32325, 18.07405], [59.32302, 18.07405], [59.32302, 18.07355]],
    },
  ];
}

export const COURSE = {
  name: 'I Bellmans fotspår',
  slug: 'bellman',
  description:
    'En ljudvandring genom Gamla stan med Carl Michael Bellman, hans figurer och hans visor. Från Kornhamnstorg ' +
    'längs Skeppsbron, upp till slottet, förbi Storkyrkan och Riddarhustorget, och tillbaka till Den Gyldene Freden. ' +
    'Drygt två kilometer, omkring 40 minuter. Du möter Bellman själv, urmakaren Fredman, Ulla Winblad eller korpral ' +
    'Mollberg, och kungen. Visorna sjungs med Bellmans egna ord till nya melodier. Ta på dig hörlurarna, starta vid ' +
    'Kornhamnstorg och följ pilen.',
  idea:
    'En Bellmanvandring i Gamla stan som också är demorundan i AudioWorlds instruktionsfilm. Guiden Elsa berättar det ' +
    'man vet; Bellman, Fredman, Ulla, Mollberg och Gustav III talar med diktade repliker, och visorna sjungs med ' +
    'originaltexterna (1790/1791) till nya melodier. Varje stopp knyter en visa till platsen där den utspelar sig. ' +
    'Rundan använder: riktat ljud (Bellman vid banken, kungen), flaggor (Fredman, kungen, Stortorget), akustiska zoner ' +
    'med dämpning (Terra Nova, Skeppsbron, Freden), slinga med paus, utlöst väg (Movitz båt), cirklande ljud (måsar, ' +
    'kajor), höjd (Storkyrkans klockor), gemensam klocka (kajorna), stå still och dolt ljud (cellen), väg med stopp som ' +
    'väntar in dig (Bellman), följande ljud som svajar (Fredman), vägval (Ulla eller Mollberg), skrämselljud ' +
    '(svärden), flaggstyrda avslutningar och språkversioner (välkomsten och finalen).',
  backgroundInfo:
    'Källor: Svenskt biografiskt lexikon (Jean Fredman), Svenskt kvinnobiografiskt lexikon (Maria Kristina ' +
    'Kiellström), sv.wikipedia.org, bellman.net, Fredmans epistlar (1790) och Fredmans sånger (1791). ' +
    'Bellman föddes 4 februari 1740 på Södermalm. Banken (Södra Bankohuset, Järntorget) 1757–1763, oavlönad. Flykten ' +
    'till Norge 1763 är omstridd. Manufakturkontoret 1764–66, Generaltulldirektionen från 1767. Pension 1775, ' +
    'Nummerlotteriets sekreterare 1776. Gift 1777 med Lovisa Fredrica Grönlund. Fredmans epistlar 1790 (förord av ' +
    'Kellgren), Fredmans sånger 1791. Gustav III sköts 16 mars 1792. Bysatt i slottets högvaktsflygel ca april–juni ' +
    '1794. Död av lungsot 11 februari 1795 i Klara församling, begravd på Klara kyrkogård; Akademiens minnessten 1851. ' +
    'Jean Fredman, urmakare, skötte Storkyrkans och Riddarholmskyrkans tornur, verkstad mitt emot Riddarhuset, död 9 ' +
    'maj 1767. Den Gyldene Freden: på Österlånggatan 51 sedan 1722; ingen dokumenterad Bellmankoppling på 1700-talet. ' +
    'Elsa och alla repliker är fiktion; visornas texter är Bellmans egna.',
  showStartWayfinding: true,
  eyesUp: false,
};
