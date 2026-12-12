# Game of Game of thrones

An Angular quiz about the characters and houses of Game of Thrones and A Song of Ice and Fire.

## Run locally

Use Node.js 22.22.3+, 24.15+, or 26+.

```sh
npm install
npm run dev
```

Open [localhost:4200](http://localhost:4200/). Run `npm run build` to build the app to `dist/westeros/browser`.

The same server accepts connections from other devices on your Wi-Fi. Use `ifconfig` to find your Wi-Fi IP and open `http://<Wi-Fi IP>:4200/` on that device.

Rounds mix choosing a character’s house, choosing a character from a house, and choosing the character described by a relationship prompt. After you answer, the game keeps the correct choice visible and shows available links inside the main image panel. Tap the main image to see it at full size. The **Next round** button fills while counting down and pauses while the full image is open. Use the button or **Enter** to advance immediately. Your browser saves your progress.

## Characters and houses

The bundled snapshot fetched on 2026-12-11 contains all **2,134 characters** and **444 houses** returned by the paginated [An API of Ice and Fire endpoints](https://github.com/joakimskoog/AnApiOfIceAndFire/wiki). Both collections are searchable in the game and take about 1.2 MB together. The game loads the snapshot and artwork locally. Run `npm run data:refresh` to update the character and house snapshots and regenerate the audit.

- The quiz has **192 photo rounds**. It uses live-action stills where available and labels out-of-character cast photographs. Surnames that would give away an answer are hidden during the guess. The character archive keeps the full API names and records, and the original illustrations remain in the assets and artwork index.
- The [bundled character relationships](public/data/character-links.json) combine the API’s family links with sourced relationships such as tutors, sworn protectors, and advisers. The file records the source of each supplemental connection.
- Each round has one direct house as its answer. The quiz uses family names, overlord links, and recorded founders to resolve multiple allegiances. Other allegiances, their cadet relatives, and their overlords stay out of the choices. Characters without a clear direct house stay in the archive.
- Character portraits and house sigils are stored in `public/assets`. Photo sources include [TVmaze cast credits](https://www.tvmaze.com/api) and published HBO stills. The [artwork index](public/data/artwork.json) lists individual sources.
- Square face crops are stored in `public/assets/portraits-face-cropped`. Click a round's main image to open its original. On macOS, regenerate the crops with `swift scripts/crop-portraits.swift`.
- Houses use their own coat of arms. A plain shield appears when a house has no verified image. The [La Garde de Nuit heraldry index](https://www.lagardedenuit.com/wiki/index.php?title=Liste_des_blasons) supplies coats of arms for playable houses and their direct overlords and vassals.
- The regional mini-maps share the same [Westeros region geometry](https://github.com/Edchy/gotmap/blob/main/public/data/regions.geojson). A map appears when the API's house region matches a boundary in that data. Dothraki characters such as Irri and Rakharo can appear through their recorded Targaryen allegiance. The map highlights the location of the house.
- **Tree** shows cadet branches and overlord–vassal relationships in separate SVG diagrams. Select a starting house, then hover over, focus, or tap any dot for its house. The audit records circular relationships.

## Data audit

The **Data audit** page and [audit JSON](public/data/audit.json) show the checks and affected record IDs.

- **One circular cadet-branch relationship.** [House Flint of the mountains (#129)](https://anapioficeandfire.com/api/houses/129) and [House Flint of Widow's Watch (#132)](https://anapioficeandfire.com/api/houses/132) each list the other as a cadet branch.
- **Zero parent cycles** among the 35 characters with a recorded father or mother. The audit also found zero parent role mismatches, overlord cycles, broken character or house references, and disagreements between house allegiances and sworn member lists.
- **37 asymmetric spouse links**, including [Alicent Hightower (#76)](https://anapioficeandfire.com/api/characters/76), who points to Viserys I. His record points to Aemma Arryn. These are review flags because the API stores a single spouse and characters can have multiple marriages.
- **65 shared character names** and **4 shared house names**. These remain distinct by record ID. For example, the API lists [two characters named Daenerys Targaryen](https://anapioficeandfire.com/api/characters?name=Daenerys%20Targaryen), born more than a century apart.

The fortress background at [public/assets/winter-fortress.jpg](public/assets/winter-fortress.jpg) was made with the built-in image generation tool using this prompt.

> Use case: illustration-story. Asset type: subtle full-screen landscape background for an original Westeros quiz interface. Wide cinematic landscape, 3:2 or wider. An ancient snow-dusted medieval stone fortress with pointed turrets and ramparts in the far upper right, rising out of rugged alpine mountains and cold rolling mist. Lower and left portions are quiet dark blue-black shadow and barely visible rocky texture, suitable behind UI. Faint pale cloud light through a stormy blue-grey sky, desaturated and low key, realistic detailed matte painting, atmospheric, restrained, premium game editorial aesthetic. No people, no text, no typography, no logo, no banner overlays or interface elements.
