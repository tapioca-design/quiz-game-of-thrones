# Game of Game of thrones

An Angular quiz about the characters and houses of Game of Thrones and A Song of Ice and Fire.

## Run locally

Use Node.js 22.22.3+, 24.15+, or 26+.

```sh
npm install
npm run start -- --host 0.0.0.0 --port 4001
```

Open `http://dev.local:4001/play` on a device connected to the same Wi-Fi. Run `npm run build` to build the app to `dist/westeros/browser`.

Each round contains seven questions and ends with a results screen. The `questionsPerRound` constant in `src/game.ts` controls the round length. The game draws questions from the bundled catalog and generates answer choices as you play. Questions mix choosing a character’s house, choosing a character from a house, choosing the character described by a relationship prompt, and identifying a character or house from an image. The image-identification questions offer three names as choices, with highlighted maps for houses in known regions. The game uses every available prompt before repeating one, varies consecutive question types when possible, and remembers which prompts you’ve seen across rounds and refreshes in the same tab. After you answer, the game highlights the correct choice and dims and blurs the two incorrect choices. Available links appear in the 4:3 main image panel. Tap the main image to see it at full size. The **Next** button fills over nine seconds and pauses while the full image is open. Use the button or **Enter** to advance immediately. After the last question, see your score and start a new round. Each noble rank requires a success rate and a minimum number of questions answered. Results and sharing use all answers from completed rounds to calculate overall success, the overall level and the best-known house. The highest rank reached is also kept as a record. The best-known house is the one with the most correct answers. Ties favor fewer mistakes, then house name. Results are saved in the current browser at this address. The live success rate counts completed rounds and answers in the current round. It first appears on the second question of the first round. Refreshing or clicking the wordmark or Play starts a fresh round and keeps the completed totals. The Info page includes the same sharing options as the results screen.

## Characters and houses

The bundled snapshot fetched on 2026-12-11 contains all **2,134 characters** and **444 houses** returned by the paginated [An API of Ice and Fire endpoints](https://github.com/joakimskoog/AnApiOfIceAndFire/wiki). Both collections are searchable in the game and take about 1.2 MB together. The game loads the snapshot and artwork locally. Run `npm run data:refresh` to update the character and house snapshots and regenerate the audit.

- House assignment questions draw from **192 characters with photos and a clear house**. Recognition questions include all photographed characters and houses with their own sigil. It uses live-action stills where available and labels out-of-character cast photographs. Surnames that would give away an answer are hidden during the guess. The character archive keeps the full API names and records, and the original illustrations remain in the assets and artwork index.
- The [bundled character relationships](public/data/character-links.json) combine the API’s family links with sourced relationships such as tutors, sworn protectors, and advisers. The file records the source of each supplemental connection.
- Each character-to-house question has one direct house as its answer. The quiz uses family names, overlord links, and recorded founders to resolve multiple allegiances. Other allegiances, their cadet relatives, and their overlords stay out of the choices. Questions about house membership use characters with a clear direct house.
- Character portraits and house sigils are stored in `public/assets`. Photo sources include [TVmaze cast credits](https://www.tvmaze.com/api) and published HBO stills. The [artwork index](public/data/artwork.json) lists individual sources.
- Square face crops are stored in `public/assets/portraits-face-cropped`. Click a question's main image to open its original. On macOS, regenerate the crops with `swift scripts/crop-portraits.swift`.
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
