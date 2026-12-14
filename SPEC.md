# SPEC.md – Star Wars: Unlimited Médiaforrás-alapú Kártyaszűrő (v1.0)

## 1. Projektcél & Probléma
* **Probléma:** A meglévő SWU adatbázisok szett, aspektus és trait alapján szűrnek, de nem lehet velük pontosan médiaforrásra (pl. *csak Andor*, *csak The Mandalorian*, *csak Rogue One*) keresni – különösen ott, ahol egy karakter több sorozatban vagy filmben is szerepel.
* **Cél:** Egy gyors, átlátható webes kártyaszűrő, amellyel pillanatok alatt összeállíthatók tematikus paklik vagy áttekinthetők egy-egy Star Wars műhöz kötődő lapok.

---

## 2. Funkcionális kör (Scope)

### MVP v1.0 (1–4. hét – Ezt építjük meg először)
* **Médiaforrás-kategóriák:** Élőszereplős sorozatok, Filmek, Animációs sorozatok, Könyvek & Képregények, Videójátékok.
* **Többes forráskapcsolat:** Egy kártyához több médiaforrás is tartozhat (pl. Ahsoka Tano → `clone-wars`, `rebels`, `the-mandalorian`, `ahsoka`).
* **Szűrési logika:**
  * Konkrét cím kiválasztása (egy vagy több forrás egyszerre).
  * Szöveges gyorskereső (kártyanév, alcím, trait alapján).
  * Alap szűrők: Szett, Aspektus, Kártyatípus (Leader, Base, Unit, Event, Upgrade).
* **Kártyanézet:** Reszponzív kártyarács (grid), amely mutatja a kártyaképet, a szettkódot és a hozzárendelt médiaforrás-címkéket.

### Későbbi verzió – Béta v2.0 (5–8. hét – Most még NEM építjük)
* Kombinált haladó szűrők (költség, ritkaság, `ÉS / VAGY` forráskapcsolat).
* Paklilista-összeállító és exportálás (SWUDB / JSON formátum).
* Saját gyűjtemény megjelölése.

---

## 3. Adatmodell-terv (Fájlok)
* `data/sources.json` – A médiaforrások törzslistája (`id`, `title`, `category`, `era`, `release_year`).
* `data/cards.json` – A kártyák alapadatai (`id`, `set`, `number`, `name`, `subtitle`, `type`, `aspects`, `traits`, `image_url`) + a saját címkéző mező: `"media_sources": ["andor", "rogue-one"]`.

---

## 4. Tech Stack (Véglegesített döntések)
* **Frontend keretrendszer:** Vite + React + Tailwind CSS
* **Adattárolás:** Statikus JSON fájlok közvetlenül a repóban (`data/cards.json`, `data/sources.json`) – 0 Ft üzemeltetés, azonnali kliensoldali szűrés.
* **Nyers kártyaadat forrása:** SWU-DB nyílt JSON API (`https://api.swu-db.com/cards/{set}`), egyszeri letöltő szkripttel (`scripts/fetch-cards.js`) helyi fájlba mentve.
* **Verziókezelés & Hosting:** GitHub repó → Vercel vagy Cloudflare Pages (ingyenes, automatikus frissítés minden `git push` után).

---

## 5. Kész van (Definition of Done – MVP v1.0)
- [ ] Az 1–3. szett alapadatai betöltve és hibamentesen validálva.
- [ ] A fő élőszereplős sorozatok és filmek médiaforrás-címkézése kész.
- [ ] A szűrés azonnal (<100 ms) frissíti a találati listát asztali gépen és mobilon is.
- [ ] 10 valós tematikus pakli-keresés pontos találatot ad.