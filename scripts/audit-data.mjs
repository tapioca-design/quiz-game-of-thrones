const id = (value) => Number(value?.match(/\/(\d+)\/?$/)?.[1]) || 0;
const recordId = (record) => id(record.url);

function findCycles(records, fields) {
  const cycles = [];
  const byId = new Map(records.map((record) => [recordId(record), record]));
  // Only report a cycle from its smallest ID to avoid repeated rotations of the same path.
  for (const start of byId.keys()) {
    const path = new Set([start]);
    function visit(current, edges) {
      const record = byId.get(current);
      for (const field of fields) {
        const values = Array.isArray(record[field]) ? record[field] : [record[field]];
        for (const value of values) {
          const next = id(value);
          const edge = { from: current, field, to: next };
          if (next === start) {
            cycles.push([...edges, edge]);
          } else if (next > start && byId.has(next) && !path.has(next)) {
            path.add(next);
            visit(next, [...edges, edge]);
            path.delete(next);
          }
        }
      }
    }
    visit(start, []);
  }
  return cycles;
}

function duplicateNames(records) {
  const groups = new Map();
  for (const record of records) {
    const name = record.name.trim().toLowerCase();
    if (!name) continue;
    const entries = groups.get(name) ?? [];
    entries.push(record);
    groups.set(name, entries);
  }
  return [...groups.values()]
    .filter((entries) => entries.length > 1)
    .sort((a, b) => a[0].name.localeCompare(b[0].name))
    .map((entries) => ({ name: entries[0].name, ids: entries.map(recordId) }));
}

// Keep the snapshot intact and record issues for the archive and relationship graph builders.
export function auditData(characters, houses, fetchedAt) {
  const byCharacter = new Map(characters.map((record) => [recordId(record), record]));
  const byHouse = new Map(houses.map((record) => [recordId(record), record]));
  const brokenReferences = [];
  const duplicateLinks = [];
  const spouseAsymmetries = [];
  const selfSpouses = [];
  const membershipMismatches = [];
  const parentRoleMismatches = [];
  const linked = new Set();

  // Check the entity in the URL as well as its numeric ID. Different collections can share IDs.
  function check(record, entity, fields, target, targetEntity) {
    for (const field of fields) {
      const values = Array.isArray(record[field]) ? record[field] : [record[field]];
      const seen = new Set();
      for (const value of values.filter(Boolean)) {
        const to = id(value);
        const issue = { entity, from: recordId(record), field, value };
        if (!new RegExp(`/api/${targetEntity}/\\d+/?$`).test(value) || !target.has(to)) {
          brokenReferences.push(issue);
        } else if (seen.has(to)) {
          duplicateLinks.push(issue);
        }
        seen.add(to);
      }
    }
  }
  for (const character of characters) {
    const from = recordId(character);
    check(character, 'characters', ['father', 'mother', 'spouse'], byCharacter, 'characters');
    check(character, 'characters', ['allegiances'], byHouse, 'houses');
    const spouseId = id(character.spouse);
    const spouse = byCharacter.get(spouseId);
    if (spouseId === from) {
      selfSpouses.push(from);
    } else if (spouse && id(spouse.spouse) !== from) {
      spouseAsymmetries.push({ from, to: spouseId, toSpouse: id(spouse.spouse) || null });
    }

    for (const field of ['father', 'mother']) {
      const parent = byCharacter.get(id(character[field]));
      const expected = field === 'father' ? 'Male' : 'Female';
      if (parent?.gender && parent.gender !== expected) {
        parentRoleMismatches.push({ from, field, to: recordId(parent), gender: parent.gender });
      }
    }

    for (const houseId of new Set(character.allegiances.map(id))) {
      const house = byHouse.get(houseId);
      if (!house) continue;
      linked.add(from);
      if (!house.swornMembers.some((value) => id(value) === from)) {
        membershipMismatches.push({ character: from, house: houseId, missing: 'swornMembers' });
      }
    }
  }

  for (const house of houses) {
    const from = recordId(house);
    check(house, 'houses', ['currentLord', 'heir', 'founder', 'swornMembers'], byCharacter, 'characters');
    check(house, 'houses', ['overlord', 'cadetBranches'], byHouse, 'houses');
    for (const characterId of new Set(house.swornMembers.map(id))) {
      const character = byCharacter.get(characterId);
      if (!character) continue;
      linked.add(characterId);
      if (!character.allegiances.some((value) => id(value) === from)) {
        membershipMismatches.push({ character: characterId, house: from, missing: 'allegiances' });
      }
    }
  }

  return {
    fetchedAt,
    stats: {
      characters: characters.length,
      houses: houses.length,
      linkedCharacters: linked.size,
      charactersWithoutHouse: characters.length - linked.size,
      charactersWithParentLinks: characters.filter((record) => record.father || record.mother).length,
      charactersWithoutName: characters.filter((record) => !record.name.trim()).length,
      housesWithoutBlazon: houses.filter((record) => !record.coatOfArms.trim()).length,
    },
    parentCycles: findCycles(characters, ['father', 'mother']),
    overlordCycles: findCycles(houses, ['overlord']),
    cadetBranchCycles: findCycles(houses, ['cadetBranches']),
    parentRoleMismatches,
    selfSpouses,
    spouseAsymmetries,
    brokenReferences,
    duplicateLinks,
    membershipMismatches,
    duplicateCharacterNames: duplicateNames(characters),
    duplicateHouseNames: duplicateNames(houses),
  };
}
