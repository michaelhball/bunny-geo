import { decks } from "../server/card-modes.mjs";

// The first deck asks about places on the map. The other decks are separate study decks a reader can turn on.
export const [mapDeck, ...studyDecks] = decks;
export const mapModes = mapDeck.modes;
