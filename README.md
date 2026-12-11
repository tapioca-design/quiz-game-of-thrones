# Banners of Westeros

An Angular quiz about the characters and houses of Game of Thrones and A Song of Ice and Fire.

## Run locally

Use Node.js 22.22.3+, 24.15+, or 26+.

```sh
npm install
npm run dev
```

Open [localhost:4200](http://127.0.0.1:4200/). Run `npm run build` to build the app to `dist/westeros/browser`.

Pick one of three houses by clicking it or pressing **1**, **2**, or **3**. The game marks the correct house and any incorrect guess, then lets you continue with **Enter** or **Next round**. Accuracy is the percentage of answered rounds you got right. Each character appears once per run, and each pool saves its own progress in your browser.

## Characters and houses

The bundled snapshot fetched on 2026-12-11 contains all **2,134 characters** and **444 houses** returned by the paginated [An API of Ice and Fire endpoints](https://github.com/joakimskoog/AnApiOfIceAndFire/wiki). Both collections are searchable in the game. The app uses the snapshot and local artwork while playing. Run `npm run data:refresh` to fetch every API page again and regenerate the audit.

- **With portraits** has 140 rounds with matched show photos or book illustrations.
- **All with a house** has 1,374 rounds. Characters with no matched image get a portrait placeholder. All 760 characters without a recorded house appear in the character archive.
- Every set of three choices contains exactly one recorded allegiance. Some records give several houses. The game picks one linked house and excludes all of the others from the distractors.
- Houses without a sourced sigil show the API's written blazon when available. The snapshot includes 41 illustrated sigils. The [artwork index](public/data/artwork.json) lists the source of each image.

## Data audit

The **Data audit** page and [audit JSON](public/data/audit.json) show the checks and affected record IDs.

- **One circular cadet-branch relationship.** [House Flint of the mountains (#129)](https://anapioficeandfire.com/api/houses/129) and [House Flint of Widow's Watch (#132)](https://anapioficeandfire.com/api/houses/132) each list the other as a cadet branch.
- **Zero parent cycles** among the 35 characters with a recorded father or mother. The audit also found zero parent role mismatches, overlord cycles, broken character or house references, and disagreements between house allegiances and sworn member lists.
- **37 asymmetric spouse links**, including [Alicent Hightower (#76)](https://anapioficeandfire.com/api/characters/76), who points to Viserys I. His record points to Aemma Arryn. These are review flags because the API stores a single spouse and characters can have multiple marriages.
- **65 shared character names** and **4 shared house names**. These remain distinct by record ID. For example, the API lists [two characters named Daenerys Targaryen](https://anapioficeandfire.com/api/characters?name=Daenerys%20Targaryen), born more than a century apart.

The fortress background at [public/assets/winter-fortress.jpg](public/assets/winter-fortress.jpg) was made with the built-in image generation tool using this prompt.

> Use case: illustration-story. Asset type: subtle full-screen landscape background for an original Westeros quiz interface. Wide cinematic landscape, 3:2 or wider. An ancient snow-dusted medieval stone fortress with pointed turrets and ramparts in the far upper right, rising out of rugged alpine mountains and cold rolling mist. Lower and left portions are quiet dark blue-black shadow and barely visible rocky texture, suitable behind UI. Faint pale cloud light through a stormy blue-grey sky, desaturated and low key, realistic detailed matte painting, atmospheric, restrained, premium game editorial aesthetic. No people, no text, no typography, no logo, no banner overlays or interface elements.
