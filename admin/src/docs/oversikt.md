# Admin i överblick

## Logga in och skapa konto {#logga-in}

Admin öppnas med en inloggningsruta, **Sign in**.

- **Email** och **Password** – fyll i och klicka på **Sign in**.
- **Need an account? Register** – växlar till **Create account**. **Have an account? Sign in** växlar tillbaka.

AudioWorld är i en sluten beta, så ett konto kräver en **inbjudningskod** från en administratör. Oftast får du en länk som öppnar registreringen med koden ifylld. Fyll i e-post, **användarnamn** (förslaget kommer från e-postadressen) och lösenord, kryssa i att du godkänner villkoren och klicka på **Register**. Kontot kan bygga rundor direkt. Se [Bjud in någon](#help/anvandare/bjud-in).

Efter registreringen får du ett mejl med en länk för att **bekräfta din e-postadress**. Du kan bygga rundor direkt, men måste bekräfta adressen innan du kan publicera. Hittar du inte mejlet klickar du **Send it again** i den lila raden högst upp. Lägg sedan in dina egna AI-nycklar under fliken **Account**. Se [Egna AI-nycklar](#help/anvandare/ai-nycklar).

### Glömt lösenordet {#glomt-losenord}

Klicka **Forgot your password?** på inloggningssidan och skriv din e-post. Du får en länk som gäller i en timme. Där väljer du ett nytt lösenord (minst 10 tecken) och loggas in. Alla andra inloggningar, till exempel på en annan dator, loggas ut.

## Ditt konto {#konto}

Under fliken **Account** finns:

- **Username** – första delen av dina rundors länkar. Se [Kort adress](#help/installningar/kort-adress).
- **API keys** – dina egna nycklar till ElevenLabs och OpenRouter.
- **Storage** – hur mycket av ditt lagringsutrymme som används.
- **Password** – byt lösenord. Dina andra inloggningar loggas ut.
- **Delete account** – raderar kontot, alla dina rundor (publicerade försvinner för besökarna), guider, scoutade platser, nycklar och filer du lagt upp. Skriv ditt lösenord och bekräfta. Det går inte att ångra. Ljudfiler som någon annans runda också använder ligger kvar.

## Roller {#roller}

| Roll | Kan |
|---|---|
| **admin** | Se och ändra alla rundor, och dela ut roller under fliken **Users**. |
| **superuser** | Skapa rundor och ändra sina egna. Ser bara sina egna rundor i rullistan. |
| **basic** | Ingenting i admin. Bara gamla konton som inte fått någon roll. |

Ljudbiblioteket (**Sounds**) är gemensamt för alla som bygger rundor. Guiderna (**Guides**) är personliga: du ser dina egna, och en admin ser allas.

## Toppraden {#topprad}

Längst upp finns, från vänster till höger:

- **AudioWorld Admin** – namnet.
- **Flikarna** – **Courses**, **Sounds**, **Guides**, **Users** (bara för admin), **Account** (ditt användarnamn, dina AI-nycklar och ditt lagringsutrymme) och **Help**.
- **Rundväljaren** (bara på fliken **Courses**) – en rullista med dina rundor. Välj en runda så laddas den på kartan. Admin kommer ihåg vilken runda du hade öppen senast.
- **+ New** – öppnar formuläret **New course** till höger. Se [Skapa en runda](#help/kom-igang/ny-runda).
- **▶ Playtest** – startar en provlyssning av den öppna rundan. Knappen är grå tills rundan har minst en punkt. Under provlyssningen heter den **■ Stop**. Se [Provlyssna](#help/provlyssna).
- **Kontot** – din e-postadress, din roll och **Sign out** som loggar ut.

## Flikarna {#flikar}

| Flik | Innehåll |
|---|---|
| **Courses** | Själva bygget: karta, punkter, verktyg och publicering. Här är du nästan hela tiden. |
| **Sounds** | Ljudbiblioteket – alla uppladdade och genererade ljudklipp. Se [Sounds](#help/ljud). |
| **Guides** | Återanvändbara berättarfigurer med röst och personlighet. Se [Guides](#help/guider). |
| **Users** | Teamet och deras roller. Syns bara för **admin**. Se [Users](#help/anvandare). |
| **Help** | Den här dokumentationen. |

När du öppnar **Help** ligger det du höll på med kvar under, även en öppen punkt i redigeraren. Klicka på en annan flik eller på webbläsarens bakåtknapp för att komma tillbaka.

## Arbetsytan på Courses {#arbetsytan}

Fliken **Courses** har tre delar:

1. **Vänsterspalten** – uppifrån: [publiceringsraden](#help/publicera), **Place a point** (punkttyperna), **Tools** (verktygen) och **Points** (punktlistan). Se [Placera och hitta punkter](#help/punkter).
2. **Kartan** i mitten. Se [Kartan](#help/kartan).
3. **Inspektören** till höger. Den visas när du redigerar en punkt, har ett verktyg öppet eller provlyssnar, och stängs annars. Bara en sak i taget får plats där: öppnar du en punkt stängs verktyget och tvärtom.

Utan vald runda står det "Pick a course above, or create one with “+ New”." i vänsterspalten. Under en provlyssning står det "Playtesting — use the controls on the right." och verktygen är dolda tills du stoppar.

## Felmeddelanden {#fel}

Går något fel (till exempel att servern inte svarar) visas en röd banderoll under toppraden med felet. Klicka på **Dismiss** för att stänga den. Fel som hör till ett formulär visas i rött inne i formuläret i stället.

## Ta bort saker {#ta-bort}

Allt som tar bort något kräver två klick: första klicket byter knappen mot en bekräftelse (till exempel **Yes, delete** och **Cancel**, eller **Delete** och **No**). Borttagna punkter, zoner, rundor och klipp går inte att ångra.
