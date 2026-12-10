# Users – användare och roller

Fliken **Users** syns bara för den som har rollen **admin**. Här ser du alla konton och delar ut roller. Rubriken heter **Team** med antalet konton.

## Roller {#roller}

| Roll | Kan |
|---|---|
| **admin** | Allt: se och ändra alla rundor och guider, och ändra andras roller. |
| **superuser** | Skapa rundor och guider och ändra sina egna. |
| **basic** | Ingenting. Används bara för gamla konton som inte fått någon roll. |

Överst summeras hur många som har varje roll.

## Bjud in någon {#bjud-in}

AudioWorld är i en sluten beta: för att skapa ett konto behövs en **inbjudningskod**. Den som registrerar sig med en kod blir **superuser** direkt och kan bygga egna rundor.

1. Längst ner under **Invite codes**: skriv vem koden är till (**note**), hur många gånger den får användas (**uses**) och hur många dagar den gäller (**days**, tomt = för alltid).
2. Klicka **+ Create**.
3. Klicka **Copy link** och skicka länken. Den öppnar registreringen med koden ifylld.

Vid registreringen väljer personen ett **användarnamn** och godkänner villkoren. Användarnamnet blir en del av adressen till personens rundor: `audioworld.bjarby.com/användarnamn/runda`.

En kod som inte behövs längre stänger du med **Revoke**. Förbrukade, utgångna och stängda koder visas gråade.

## Egna AI-nycklar {#ai-nycklar}

AI-funktionerna (röster, ljudeffekter, assistenten, bilder) körs på varje författares **egna** nycklar till ElevenLabs och OpenRouter. Författaren lägger in dem under fliken **Account**. De sparas krypterat och visas aldrig igen.

Admins använder sajtens egna nycklar. Kryssa i **Site AI keys** på någons kort om du vill att hen också ska få använda sajtens nycklar när hen saknar egna.

## Lagringsutrymme {#lagring}

Varje författare har ett tak för uppladdade och genererade filer (standard 500 MB). Skriv ett annat antal MB i rutan på kortet för att ändra det, eller töm rutan för att gå tillbaka till standard. Admins har inget tak.

## Anmälningar {#anmalningar}

Besökare kan anmäla en publicerad runda med **Report this walk** längst ner på rundans startsida: farlig väg, stötande innehåll, upphovsrätt, privat information eller annat, med en valfri beskrivning och kontaktadress. Alla admins får ett mejl.

Anmälningarna listas under **Reports** på fliken Users, öppna först:

- **Open walk ↗** öppnar rundan som en besökare ser den.
- **Unpublish** tar ner rundan. Utkastet finns kvar hos författaren.
- **Mark handled** markerar anmälan som hanterad; den visas sedan gråad.

## Stänga av ett konto {#stang-av}

Kontrollerna nedan (och **Site AI keys** och lagringsrutan) finns bara på kort för konton som inte är admin. Vill du stänga av eller radera en annan admin ändrar du först hens roll. Den sista admin kan aldrig tas bort eller degraderas.

Tar en admin ner någon annans runda (**Unpublish**) låses den: författaren kan inte publicera den igen själv, bara en admin kan det.


**Suspend** stänger av kontot: personen kan inte logga in, och hens publicerade rundor försvinner för besökarna. Rundorna finns kvar och kommer tillbaka med **Restore**.

Vill du bara ta ner en enskild runda öppnar du den och klickar **Unpublish** i publiceringsraden.

**Delete** på kortet raderar kontot för gott, med alla rundor, guider och filer. Använd det när någon ber om att bli raderad och inte kan göra det själv, eller vid upprepade brott mot villkoren. Det går inte att ångra.

## Ändra roll {#ge-roll}

1. Hitta personen bland korten. Har teamet fler än fyra konton finns en sökruta (e-post eller användarnamn).
2. Välj roll i rullistan på personens kort. Ändringen gäller direkt – personen behöver bara ladda om sidan.

Ditt eget kort ligger först och är märkt **you**. Du kan inte ändra din egen roll eller stänga av dig själv.

Varje kort visar initialer, e-postadress, användarnamn och när kontot skapades (**Joined**).
