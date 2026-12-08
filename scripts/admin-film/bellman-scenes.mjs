/**
 * The Bellman film (`record.mjs --film bellman`): how the walk "I Bellmans fotspår" through
 * Gamla stan is built in the admin. Scenes 03–08 start it from scratch ("Min Bellmanrunda");
 * 09–16 go through the finished walk (scripts/bellman, imported in the admin first); 17 publishes
 * the draft and 18 shows the listener's side in the client.
 */
import { card, check, editPoint, field, setNumber, toolBtn } from './scenes.mjs';

export { card };
export const FULL = 'I Bellmans fotspår';
export const MINE = 'Min Bellmanrunda';

// Places on the map (the walk's own coordinates, see scripts/bellman/course.mjs).
const AT = {
  start: [59.32266, 18.07146],
  jarntorget: [59.3229, 18.0733],
  gaffel: [59.324, 18.0745],
  skeppsbron: [59.3249, 18.0765],
  slottet: [59.3264, 18.0702],
  storkyrkan: [59.3259, 18.0695],
  riddarhustorget: [59.3256, 18.0678],
  yxsmed: [59.3249, 18.0685],
  freden: [59.3232, 18.0733],
};
const GUIDE_VOICE = 'Någonstans i Sverige — Journalen · generated';

export const SCENES = [
  {
    id: 'intro',
    chapter: 'Inledning',
    card: { kicker: 'Instruktionsfilm', title: 'I Bellmans fotspår', sub: 'Så bygger du en ljudvandring i AudioWorld, med visor, figurer och krogar i Gamla stan.', image: 'cover' },
    vo: `Hej! Jag heter Lova. I den här filmen bygger vi en ljudvandring genom Gamla stan i Stockholm, i Carl Michael Bellmans fotspår. Med hans figurer, hans krogar och hans visor, sjungna på platserna där de utspelar sig. Först visar jag steg för steg hur man börjar i AudioWorlds admin. Sedan går vi igenom hur den färdiga rundan är byggd, och hur den ser ut för besökaren.`,
  },
  {
    id: 'overview',
    chapter: 'Översikt',
    course: FULL,
    view: [59.3246, 18.0718, 16],
    vo: `Admin har fyra flikar. {tabs}Courses för rundorna, Sounds för ljudbiblioteket, Guides för röster och personer, och Help med all dokumentation. {types}Till vänster finns punkttyperna, {tools}verktygen {list}och listan över rundans alla ljud. {map}I mitten ligger kartan, {legend}och varje färg är en punkttyp.`,
    async run(a, at) {
      const p = a.page;
      await at('tabs');
      for (const t of ['Courses', 'Sounds', 'Guides', 'Help']) {
        await a.hover(p.locator('.tabs .tab', { hasText: t }));
        await a.sleep(650);
      }
      await at('types');
      await a.spot('.type-grid', 1400);
      await at('tools');
      await a.spot('.tool-row', 1400);
      await at('list');
      await a.spot('.point-list', 1400);
      await at('map');
      await a.moveTo(1000, 420);
      await a.fly(59.3248, 18.0712, 17, 1.4);
      await at('legend');
      await a.spot('.legend', 1800);
    },
  },
  {
    id: 'new-course',
    chapter: 'Skapa rundan',
    course: FULL,
    vo: `Vi börjar från noll. {new}Klicka på plus New, {name}skriv ett namn {create}och klicka på Create. {goto}Sök fram Gamla stan på kartan. {settings}Under Settings skriver du det besökaren ser på startsidan: {desc}en beskrivning {cover}och en omslagsbild. {idea}Idén och bakgrunden är dina egna anteckningar. {bg}Här skriver vi vilka källor vi har använt, och vad som är diktat. Besökaren ser det aldrig, men AI:n läser det när den hjälper till. {save}Spara.`,
    async run(a, at, ctx) {
      const p = a.page;
      await at('new');
      await a.click(p.getByRole('button', { name: '+ New' }));
      await at('name');
      await a.type(p.locator('.inspector input.input').first(), MINE);
      await at('create');
      await a.click(p.getByRole('button', { name: 'Create' }));
      await at('goto');
      await a.type('.map-search__input', 'Gamla stan, Stockholm');
      await a.click('.map-search__btn');
      await a.sleep(1800);
      await a.fly(59.3238, 18.0728, 17, 1.2);
      await at('settings');
      await a.click(toolBtn(p, 'Settings'));
      await at('desc');
      await a.type(field(p, 'Description'), 'En ljudvandring genom Gamla stan med Bellmans figurer och visor.', { delay: 26 });
      await at('cover');
      await a.hover(p.getByRole('button', { name: 'Upload…' }));
      await p.locator('.inspector input[type=file][accept^="image/"]').setInputFiles(ctx.coverFile);
      await a.sleep(1200);
      await at('idea');
      await a.type(field(p, 'The idea'), 'Bellmans visor, sjungna på platserna där de utspelar sig.', { delay: 26 });
      await at('bg');
      await a.type(field(p, 'Background'), 'Källor: Svenskt biografiskt lexikon, Fredmans epistlar 1790. Replikerna är diktade.', { delay: 18 });
      await at('save');
      await a.click(p.locator('.course-details').getByRole('button', { name: 'Save' }));
    },
  },
  {
    id: 'route',
    chapter: 'Rita rutten',
    course: MINE,
    view: [59.3233, 18.0728, 18],
    vo: `Sedan ritar vi rutten. {route}Klicka på Route {draw}och Draw the route, {clicks}och klicka ut vägen: från Kornhamnstorg över Järntorget och upp längs Österlånggatan. {finish}Klicka på Finish. {stats}Admin räknar ut längden och ungefär hur lång tid det tar att gå, och rutten syns på besökarens karta.`,
    async run(a, at) {
      const p = a.page;
      await at('route');
      await a.click(toolBtn(p, 'Route'));
      await at('draw');
      await a.click(p.getByRole('button', { name: 'Draw the route' }));
      await at('clicks');
      for (const [lat, lng] of [
        [59.32266, 18.07146], [59.32258, 18.07205], [59.32262, 18.0726], [59.32274, 18.07307],
        [59.32299, 18.07347], [59.32325, 18.07362], [59.32351, 18.07371], [59.3238, 18.07375], [59.32402, 18.07377],
      ]) await a.clickMap(lat, lng, { after: 280 });
      await at('finish');
      await a.click(p.locator('.route-panel').getByRole('button', { name: 'Finish' }));
      await at('stats');
      await a.spot('.route-panel__stats', 2400);
    },
  },
  {
    id: 'guide',
    chapter: 'Guider och röster',
    course: MINE,
    vo: `Rundan har en guide och flera figurer, och var och en har sin egen röst. {guides}Under Guides {new}skapar du en ny guide, {name}till exempel Bellman själv. {persona}Beskriv personen med några ord, {enhance}och låt Enhance skriva ut en hel persona. Den använder AI:n när den skriver repliker åt honom. {voice}Välj en röst. Bellmans röst har vi designat i ElevenLabs. {idle}Gångljudet spelas när guiden går mellan sina stopp.`,
    async run(a, at) {
      const p = a.page;
      await at('guides');
      await a.click(p.locator('.tabs .tab', { hasText: 'Guides' }));
      await at('new');
      await a.click(p.getByRole('button', { name: '+ New guide' }));
      await at('name');
      await a.type(p.locator('.gen-panel input.input').first(), 'Bellman');
      await at('persona');
      await a.type(p.locator('.gen-panel textarea').first(), 'Kvick och teatralisk skald i 1700-talets Stockholm, alltid skuldsatt', { delay: 24 });
      await at('enhance');
      await a.click(p.getByRole('button', { name: '✨ Enhance' }));
      await p.waitForFunction(() => (document.querySelector('.gen-panel textarea')?.value.length ?? 0) > 90, null, { timeout: 120000 });
      await at('voice');
      const voice = p.locator('.gen-panel .form-field', { hasText: 'Narration voice' }).locator('select');
      await a.hover(voice);
      await voice.selectOption({ label: 'Bellman – Skalden · generated' }).catch(() => {});
      await at('idle');
      const idle = p.locator('.gen-panel .form-field', { hasText: 'Idle sound' }).locator('select');
      await a.hover(idle);
      const steps = (await idle.locator('option').allTextContents()).find((o) => o.trim().endsWith('Bellman visar vägen'));
      if (steps) await idle.selectOption({ label: steps });
      await a.sleep(1400);
      await a.click(p.locator('.gen-panel').getByRole('button', { name: 'Cancel' }));
      await a.click(p.locator('.tabs .tab', { hasText: 'Courses' }));
    },
  },
  {
    id: 'point',
    chapter: 'Första ljudpunkten',
    course: MINE,
    view: [59.3228, 18.0717, 18],
    vo: `Nu den första ljudpunkten. {static}Välj Static {place}och klicka där ljudet ska finnas, här på Kornhamnstorg. {name}Ge den ett namn {facts}och skriv det du vet i faktarutan. {narrate}Under Narrate this point {voice}väljer vi guidens röst. {write}Write narration skriver en berättelse utifrån faktan, {text}och texten kan du redigera fritt. {render}Render audio läser in den, {player}och klippet hamnar direkt i punkten. {upload}Har du en egen inspelning, till exempel en visa med riktiga musiker, laddar du upp den här i stället. {radius}Ställ in hur långt ljudet hörs, {save}och spara.`,
    async run(a, at) {
      const p = a.page;
      await at('static');
      await a.click(p.locator('.type-btn', { hasText: 'Static' }));
      await at('place');
      await a.clickMap(59.32266, 18.07146);
      await at('name');
      await a.type(field(p, 'Name'), 'Välkommen');
      await at('facts');
      await a.type(
        field(p, 'Facts / notes'),
        'Kornhamnstorg, med utsikt mot Södermalm där Bellman föddes 4 februari 1740. Hans visor utspelar sig i Gamla stans gränder och krogar.',
        { delay: 13 }
      );
      await at('narrate');
      await a.click(p.locator('.inspector summary', { hasText: 'Narrate this point' }));
      await at('voice');
      const voice = field(p, 'Voice / persona');
      await a.spot(voice, 1200);
      await a.select(voice, GUIDE_VOICE).catch(() => {});
      await at('write');
      await a.click(p.locator('.inspector button', { hasText: 'Write narration' }));
      await p.waitForFunction(() => {
        const t = [...document.querySelectorAll('.inspector textarea')].find((x) => x.placeholder.startsWith('What the listener hears'));
        return t && t.value.length > 40;
      }, null, { timeout: 120000 });
      await at('text');
      await a.reveal(field(p, 'Narration (what’s spoken)'));
      await a.spot(field(p, 'Narration (what’s spoken)'), 1800);
      await at('render');
      await a.click(p.locator('.inspector button', { hasText: 'Render audio' }));
      await p.locator('.inspector audio.clip-preview').first().waitFor({ timeout: 120000 });
      await at('player');
      await a.reveal(p.locator('.inspector audio.clip-preview').first());
      await a.spot(p.locator('.inspector audio.clip-preview').first(), 1500);
      await at('upload');
      await a.hover(p.locator('.inspector').getByRole('button', { name: /Upload/ }).first()).catch(() => {});
      await at('radius');
      await a.reveal(field(p, 'Audible radius (m)'));
      await setNumber(a, field(p, 'Audible radius (m)'), 20);
      await at('save');
      await a.click(p.locator('.inspector .actions').getByRole('button', { name: 'Save' }));
    },
  },
  {
    id: 'library',
    chapter: 'Ljudbiblioteket',
    course: MINE,
    vo: `Visorna och ljudeffekterna samlas i ljudbiblioteket, under Sounds. {gen}Ljudeffekter kan du generera med AI genom att beskriva dem, {prompt}till exempel sorlet på en krog. {cards}Varje klipp får ett kort, där du kan lyssna och döpa om det, {used}och se hur många punkter som använder det. {songs}Visorna i den här rundan sjungs med Bellmans egna ord från sjuttonhundranittio, till nya melodier.`,
    async run(a, at) {
      const p = a.page;
      await a.click(p.locator('.tabs .tab', { hasText: 'Sounds' }));
      await at('gen');
      await a.spot('.gen-panel', 1800);
      await at('prompt');
      await a.type('.gen-panel textarea', 'Sorl på en trång 1700-talskrog, tennstop som klirrar, ingen musik', { delay: 26 });
      await a.hover(p.locator('.gen-panel').getByRole('button', { name: 'Generate' }));
      await at('cards');
      const card = p.locator('.sound-card', { hasText: 'Terra Nova' }).first();
      await card.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })).catch(() => {});
      await a.sleep(700);
      await a.spot(card, 1800);
      await at('used');
      await a.spot(card.locator('.used-pill'), 1500).catch(() => {});
      await at('songs');
      const song = p.locator('.sound-card', { hasText: 'Ulla Winblad' }).first();
      await song.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })).catch(() => {});
      await a.sleep(700);
      await a.spot(song, 2000).catch(() => {});
      await a.click(p.locator('.tabs .tab', { hasText: 'Courses' }));
    },
  },
  {
    id: 'zone',
    chapter: 'Krogen som akustisk zon',
    course: MINE,
    view: [59.32402, 18.07455, 19],
    vo: `Krogen Terra Nova i Gaffelgränd blir en akustisk zon. {zones}Öppna Zones {draw}och rita zonen runt gränden, hörn för hörn. {finish}Klicka på Finish. {reverb}Välj klang, här room, ett rum, {wet}och hur mycket efterklang det ska vara. {bg}Som bakgrund väljer vi krogsorlet ur biblioteket, {preview}och lyssnar med Preview. {occl}Står besökaren utanför zonen låter ljuden därinne dämpade, som genom en vägg. {save}Spara med Save zone changes.`,
    async run(a, at) {
      const p = a.page;
      await at('zones');
      await a.click(toolBtn(p, 'Zones'));
      await at('draw');
      await a.click(p.getByRole('button', { name: '+ Draw a zone' }));
      for (const [lat, lng] of [[59.32408, 18.0745], [59.32408, 18.07502], [59.32391, 18.07502], [59.32391, 18.0745]]) {
        await a.clickMap(lat, lng, { after: 350 });
      }
      await at('finish');
      await a.click(p.locator('.inspector').getByRole('button', { name: 'Finish' }));
      await at('reverb');
      const row = p.locator('.zone-row').last();
      await a.select(row.locator('select.select').first(), 'room');
      await at('wet');
      const slider = row.locator('input[type=range]').first();
      const b = await a.hover(slider);
      await a.clickAt(b.x + b.width * 0.45, b.y + b.height / 2);
      await at('bg');
      const lib = row.locator('.zone-row__wet', { hasText: 'background loop' }).locator('select');
      await a.hover(lib);
      const tavern = (await lib.locator('option').allTextContents()).find((o) => o.includes('Terra Nova — bakgrund'));
      if (tavern) await lib.selectOption({ label: tavern });
      await a.sleep(400);
      await at('preview');
      await a.click(row.getByRole('button', { name: '▶ Preview' }));
      await a.sleep(2200);
      await a.click(row.getByRole('button', { name: '■ Stop preview' }));
      await at('occl');
      await a.moveTo(...Object.values(await a.mapPx(59.324, 18.0742)));
      await at('save');
      await a.click(p.getByRole('button', { name: 'Save zone changes' }));
    },
  },
  {
    id: 'full',
    chapter: 'Den färdiga rundan',
    course: MINE,
    vo: `Resten av rundan har vi byggt på samma sätt. {pick}Så här blev I Bellmans fotspår. {fit}Den går från Kornhamnstorg längs Skeppsbron upp till slottet, förbi Storkyrkan och Riddarhustorget, och tillbaka till Den Gyldene Freden. Drygt två kilometer. {route}Den streckade linjen är rutten, {points}och listen visar rundans tjugoåtta ljud. Nu tittar vi på hur de är inställda.`,
    async run(a, at) {
      const p = a.page;
      await at('pick');
      await a.select('.topbar__select', FULL);
      await a.sleep(1500);
      await at('fit');
      await a.fitTo([[59.3221, 18.0670], [59.3268, 18.0782]], 1.4);
      await at('route');
      await a.moveTo(...Object.values(await a.mapPx(59.3240, 18.0738)));
      await a.moveTo(...Object.values(await a.mapPx(59.3255, 18.0757)), 900);
      await a.moveTo(...Object.values(await a.mapPx(59.3260, 18.0730)), 900);
      await at('points');
      await a.spot('.point-list', 2200);
    },
  },
  {
    id: 'static',
    chapter: 'Riktning, höjd och flaggor',
    course: FULL,
    vo: `{welcome}Välkomsten finns {lang}även på engelska. Har besökarens telefon engelska, hörs den versionen. {bank}Bellman vid banken är ett riktat ljud. {dir}Han står vid fasaden och hörs ut över Järntorget, men inte bakom sig. {fredman}Fredman ligger i rännstenen vid krogen Kryp-In, {height}bara tre decimeter upp, {flag}och när besökaren har hört honom sätts flaggan FREDMAN. Den får betydelse senare. {terra}Bröderna på Terra Nova sjunger i en slinga, {gap}med tjugo sekunders paus mellan varven.`,
    async run(a, at) {
      const p = a.page;
      await at('welcome');
      await editPoint(a, 'Välkommen');
      await a.fly(...AT.jarntorget, 18, 1.2);
      await at('lang');
      await a.click(p.locator('.inspector summary', { hasText: 'Narration languages' }));
      await a.spot(p.locator('.inspector .lang-row').first(), 2000);
      await at('bank');
      await editPoint(a, 'Bellman vid banken');
      await at('dir');
      await a.reveal(check(p, 'Directional'));
      await a.spot(check(p, 'Directional').locator('xpath=..'), 2200);
      await at('fredman');
      await editPoint(a, 'Fredman vid Kryp-In');
      await at('height');
      await a.reveal(field(p, 'Height'));
      await a.spot(field(p, 'Height'), 1400);
      await at('flag');
      await a.reveal(field(p, 'Sets flags when visited'));
      await a.spot(field(p, 'Sets flags when visited'), 1600);
      await at('terra');
      await editPoint(a, 'Bröderna på Terra Nova');
      await a.fly(...AT.gaffel, 18, 1.2);
      await at('gap');
      await a.reveal(field(p, 'Pause before looping (s)'));
      await a.spot(field(p, 'Pause before looping (s)'), 1600);
    },
  },
  {
    id: 'moving',
    chapter: 'Båten, måsarna och klockorna',
    course: FULL,
    vo: `{boat}Uppe på Skeppsbron lägger Movitz ut med sin båt. Det är en utlöst väg. {trigger}Båten ligger stilla vid kajen tills besökaren är inom hundra meter, {speed}och ror sedan ut på vattnet medan han sjunger Stolta stad. Ljudet följer båten och tonar bort. {gulls}Ovanför cirklar måsar. {bells}Vid Storkyrkan ringer klockorna {height}fyrtiofem meter upp, {loop}i en slinga med hundra sekunders paus. {jackdaws}Runt tornet cirklar kajor, {global}och de går på en gemensam klocka: alla som står vid tornet hör dem på samma ställe samtidigt.`,
    async run(a, at) {
      const p = a.page;
      await at('boat');
      await editPoint(a, 'Movitz ror till Djurgården');
      await a.fly(...AT.skeppsbron, 17, 1.2);
      await at('trigger');
      await a.reveal(field(p, 'Trigger radius (m)'));
      await a.spot(field(p, 'Trigger radius (m)'), 1600);
      await at('speed');
      await a.spot(p.locator('.inspector .number-grid').first(), 1800);
      await at('gulls');
      await editPoint(a, 'Måsar över Strömmen');
      await a.reveal(field(p, 'Orbit radius (m)'));
      await a.spot(p.locator('.inspector .number-grid').first(), 1600);
      await at('bells');
      await editPoint(a, 'Storkyrkans klockor');
      await a.fly(...AT.storkyrkan, 18, 1.2);
      await at('height');
      await a.reveal(field(p, 'Height'));
      await a.spot(field(p, 'Height'), 1400);
      await at('loop');
      await a.spot(field(p, 'Pause before looping (s)'), 1600);
      await at('jackdaws');
      await editPoint(a, 'Kajorna kring tornet');
      await at('global');
      await a.reveal(p.locator('.inspector .seg', { hasText: 'Global' }));
      await a.spot(p.locator('.inspector .seg', { hasText: 'Global' }).locator('xpath=..'), 2000);
    },
  },
  {
    id: 'path',
    chapter: 'Bellman visar vägen',
    course: FULL,
    vo: `{bellman}Från Storkyrkan visar Bellman vägen. Det är en väg med stopp. {stops}Vid tornet och vid Kolmätargränd stannar han och berättar, och vid Kolmätargränd sjunger han om natten när det brann. {wait}Med Wait for the listener väntar han om besökaren blir efter, {wayfind}och skärmen visar var han är. Han vaknar först när besökaren har träffat kungen. {fredman}Vid Riddarhustorget dyker Fredman upp igen. Han är ett följande ljud {mode}som svajar från öra till öra, som en berusad vän vid din sida. {req}Och han kräver flaggan FREDMAN, så han känner igen dig från Kryp-In.`,
    async run(a, at) {
      const p = a.page;
      await at('bellman');
      await editPoint(a, 'Bellman visar vägen');
      await a.fly(...AT.storkyrkan, 18, 1.2);
      await at('stops');
      await a.reveal(p.locator('.inspector .stops'), 'start');
      await a.spot(p.locator('.inspector .stops'), 2400);
      await a.click(p.locator('.inspector .stop-entry').nth(1).locator('summary').first());
      await a.sleep(800);
      await at('wait');
      await a.reveal(check(p, 'Wait for the listener'));
      await a.spot(check(p, 'Wait for the listener'), 1600);
      await at('wayfind');
      await a.spot(check(p, 'Show direction'), 1400);
      await at('fredman');
      await editPoint(a, 'Fredman vid Riddarhustorget');
      await a.fly(...AT.riddarhustorget, 18, 1.2);
      await at('mode');
      await a.reveal(field(p, 'Follow behavior'));
      await a.spot(field(p, 'Follow behavior'), 1800);
      await at('req');
      await a.reveal(field(p, 'Requires flags to activate'));
      await a.spot(field(p, 'Requires flags to activate'), 1800);
    },
  },
  {
    id: 'hidden',
    chapter: 'Dolda ljud och skrämselljud',
    course: FULL,
    vo: `{cell}På slottets borggård finns ett dolt ljud: Bellman i arresten, där han satt bysatt för en skuld sjuttonhundranittiofyra. {still}Han hörs bara om besökaren står stilla i fem sekunder, {flee}tystnar om man rör sig, {hidden}och syns inte på skärmen. {req}Och han vaknar först när man har träffat kungen. {swords}I Yxsmedsgränd väntar ett skrämselljud: {tr}två gubbar med långa svärd, som är tysta tills besökaren är sex meter bort.`,
    async run(a, at) {
      const p = a.page;
      await at('cell');
      await editPoint(a, 'Bellman i cellen');
      await a.fly(...AT.slottet, 18, 1.2);
      await at('still');
      await a.reveal(field(p, 'Reveal after standing still'));
      await a.spot(field(p, 'Reveal after standing still'), 1600);
      await at('flee');
      await a.spot(check(p, 'Flees on movement'), 1400);
      await at('hidden');
      await a.reveal(check(p, 'Hidden on the listener'));
      await a.spot(check(p, 'Hidden on the listener'), 1400);
      await at('req');
      await a.reveal(field(p, 'Requires flags to activate'));
      await a.spot(field(p, 'Requires flags to activate'), 1600);
      await at('swords');
      await editPoint(a, 'Två gubbar med svärd');
      await a.fly(...AT.yxsmed, 18, 1.2);
      await at('tr');
      await a.reveal(field(p, 'Jumpscare trigger radius'));
      await a.spot(field(p, 'Jumpscare trigger radius'), 1600);
    },
  },
  {
    id: 'story',
    chapter: 'Vägval och flaggor',
    course: FULL,
    vo: `Flaggor styr berättelsen. {fredman}Fredman pekar med Next sound ut två vägar, {arrows}som syns som pilar på kartan. {group}Ullas väg och Mollbergs väg ligger i samma exklusiva grupp. {sets}Den väg besökaren går in på först sätter sin flagga och låser den andra. {ulla}Ulla Winblad kräver flaggan ULLA, och Mollberg flaggan MOLLBERG. {final}Finalen vid Den Gyldene Freden kräver flaggan STORTORGET. Besökaren går förbi Freden redan i början, men då är den tyst. Först på vägen tillbaka hörs den. {check}Innan du publicerar kontrollerar admin att varje flagga går att nå.`,
    async run(a, at) {
      const p = a.page;
      await at('fredman');
      await editPoint(a, 'Fredman vid Riddarhustorget');
      await a.fly(...AT.riddarhustorget, 17, 1.2);
      await a.reveal(p.locator('.inspector .next-sounds'));
      await a.spot(p.locator('.inspector .next-sounds'), 1800);
      await at('arrows');
      await a.moveTo(...Object.values(await a.mapPx(59.32545, 18.0676)));
      await a.moveTo(...Object.values(await a.mapPx(59.32565, 18.0688)), 900);
      await at('group');
      await editPoint(a, 'Ullas väg');
      await a.reveal(field(p, 'Exclusive group'));
      await a.spot(field(p, 'Exclusive group'), 1800);
      await at('sets');
      await a.spot(field(p, 'Sets flags when visited'), 1700);
      await at('ulla');
      await editPoint(a, 'Ulla Winblad');
      await a.reveal(field(p, 'Requires flags to activate'));
      await a.spot(field(p, 'Requires flags to activate'), 1700);
      await at('final');
      await editPoint(a, 'Den Gyldene Freden');
      await a.fly(...AT.freden, 18, 1.2);
      await a.reveal(field(p, 'Requires flags to activate'));
      await a.spot(field(p, 'Requires flags to activate'), 1700);
      await at('check');
      await a.click(p.locator('.inspector .actions').getByRole('button', { name: 'Cancel' }));
      await a.spot('.section.publish', 2000);
    },
  },
  {
    id: 'playtest',
    chapter: 'Provlyssna',
    course: FULL,
    vo: `Med Playtest provlyssnar du direkt i webbläsaren. {play}Klicka på Playtest och ta på dig hörlurarna. {drag}Dra lyssnaren dit du vill börja, här till Gaffelgränd, {walk}och klicka på kartan för att gå. {zone}Utanför zonen hörs krogen dämpad, som genom en vägg. Inne i zonen hörs bröderna på Terra Nova klart, med krogens klang och sorl. {list}Panelen visar vilka ljud som hörs, varifrån och hur långt bort. Lyssna!`,
    // What the playtest plays is recorded from the page and mixed in under the voice; the
    // last seconds are the krog alone.
    sound: { db: 0 },
    hold: 9,
    async run(a, at) {
      const p = a.page;
      await at('play');
      await a.click(p.getByRole('button', { name: '▶ Playtest' }));
      await p.evaluate(() => window.__awMap.setView([59.32395, 18.0742], 19, { animate: false }));
      await a.sleep(600);
      await at('drag');
      // Drag the virtual listener from the course start to Österlånggatan × Pelikansgränd.
      const marker = p.locator('.aw-listener').first();
      await p.evaluate(() => window.__awMap.setView([59.3233, 18.0730], 17, { animate: false }));
      await a.sleep(500);
      const from = await a.hover(marker);
      await p.mouse.down();
      const to = await a.mapPx(59.324, 18.0743);
      await a.moveTo(to.x, to.y, 1400);
      await p.mouse.up();
      await a.sleep(300);
      await a.fly(59.324, 18.0745, 19, 1.0);
      await at('walk');
      await p.locator('.preview .seg button', { hasText: 'Jog' }).click();
      await a.clickMap(59.32401, 18.07468);
      await at('zone');
      await a.sleep(1500);
      await at('list');
      await a.spot('.preview-list', 2400);
      void from;
    },
  },
  {
    id: 'assistant',
    chapter: 'AI-assistenten',
    course: FULL,
    vo: `AI-assistenten känner hela rundan: idén, källorna, rutten och alla ljud. {open}Öppna AI assistant {ask}och fråga, eller be den bygga något. {send}Här ber vi den visa på kartan var visorna sjungs. Den kan också skapa och ändra punkter, skriva repliker, ta fram röster och ljudeffekter. Men den raderar aldrig något.`,
    tailWait: async (page) => {
      // Let the reply finish streaming (the Send button comes back), then hold a moment.
      await page.locator('.ai__composer button[type=submit]').waitFor({ timeout: 150000 });
      await page.waitForTimeout(2500);
    },
    async run(a, at) {
      const p = a.page;
      await at('open');
      await a.click(toolBtn(p, 'AI assistant'));
      const fresh = p.locator('.ai').getByRole('button', { name: 'New' });
      if (await fresh.isVisible().catch(() => false)) await a.click(fresh);
      await at('ask');
      await a.type('.ai__input', 'Visa på kartan var visorna sjungs, och säg kort vilken visa som hör till vilken plats.', { delay: 22 });
      await at('send');
      await a.click(p.getByRole('button', { name: 'Send' }));
    },
  },
  {
    id: 'publish',
    chapter: 'Publicera och dela',
    course: MINE,
    view: [59.3233, 18.0728, 17],
    vo: `När rundan är klar publicerar du den. {check}Flight check visar fel som måste rättas, och varningar. {publish}Klicka på Publish. {share}Under Share får du länken och en QR-kod att sätta upp vid starten. {settings}Under Settings väljer du rundans korta adress, {options}om besökaren ska få vägbeskrivning till start, {export}och du kan exportera hela rundan som en fil.`,
    async run(a, at) {
      const p = a.page;
      await at('check');
      await a.spot('.section.publish', 1600);
      await at('publish');
      await a.click(p.locator('.section.publish').getByRole('button', { name: /^Publish/ }));
      await a.sleep(1200);
      await at('share');
      await a.click(p.getByRole('button', { name: '🔗 Share' }));
      await a.sleep(900);
      await a.spot('.share__qr', 2000);
      await at('settings');
      await a.click(toolBtn(p, 'Settings'));
      await a.reveal(field(p, 'Short address'));
      await a.spot(field(p, 'Short address'), 1800);
      await at('options');
      await a.spot(p.locator('.course-settings .course-check'), 1800);
      await at('export');
      await a.hover(p.getByRole('button', { name: '⭳ Export' }));
    },
  },
  {
    id: 'listener',
    chapter: 'Så upplever besökaren rundan',
    client: '/bellman?sim=1',
    sound: { db: -2 },
    hold: 4,
    vo: `Så här ser det ut för besökaren. {open}Länken öppnar rundans startsida, med omslaget, beskrivningen, längden {where}och var rundan börjar. {start}Besökaren tar på sig hörlurarna och startar. {map}Kartan visar rutten och var man är, {radar}radarn visar ljuden runt omkring, {arrow}och pilen pekar mot nästa ljud. Resten sköter hörlurarna.`,
    async run(a, at) {
      const p = a.page;
      await at('open');
      await a.spot('.gate-hero', 1600).catch(() => {});
      await at('where');
      await a.reveal(p.locator('.gate-main .leaflet-container').first()).catch(() => {});
      await a.sleep(1200);
      await at('start');
      await a.click(p.getByRole('button', { name: 'Start simulation' }));
      await a.sleep(2500);
      await at('map');
      await a.moveTo(720, 380);
      await at('radar');
      await a.spot('.radar', 1800).catch(() => {});
      await at('arrow');
      await a.moveTo(720, 300, 800);
    },
  },
  {
    id: 'outro',
    chapter: 'Avslutning',
    card: { kicker: 'I Bellmans fotspår', title: 'Gå rundan själv', sub: 'Starta vid Kornhamnstorg i Gamla stan, ta på dig hörlurarna och följ pilen. Drygt två kilometer, omkring fyrtio minuter.', image: 'cover' },
    vo: `Det var allt för den här gången. Gå gärna rundan själv: starta vid Kornhamnstorg, ta på dig hörlurarna och följ pilen. Och har du frågor, så finns svaren under Help. Lycka till med din egen runda!`,
  },
];
