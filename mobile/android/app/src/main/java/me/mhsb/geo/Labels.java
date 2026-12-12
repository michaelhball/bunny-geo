package me.mhsb.geo;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The decks, card modes, place types and ratings, with the words the screens show for them.
 * The build writes labels.json from server/card-modes.mjs, so the website and the app share them.
 * An id the file does not name shows as the id itself.
 */
final class Labels {
    /** A deck, its directions and the directions settings fall back to, which are all of them unless the table lists defaults. */
    record Deck(String id, String name, List<String> modes, List<String> defaults) {}

    /** Decks in the order settings show them. */
    final List<Deck> decks;
    /** Place types a player can choose to study, in the order lists show them. */
    final List<String> selectableKinds;
    /** Every place type, in the order lists show them. */
    final List<String> kinds;
    final String ratingQuestion;
    /** The heading and answer label of a question that asks a highlighted country's name. */
    final String namePrompt, namePlaceholder;
    /** The heading and answer label of the US states game's question. */
    final String statePrompt, statePlaceholder;
    /** The map games' IDs, in the order the games list shows them. */
    final List<String> games;
    private final Map<String, String> gameNames = new HashMap<>();
    /** The four rating labels, from Again to Easy. */
    final List<String> ratings;
    private final Map<String, List<Integer>> ratingOffers = new HashMap<>();
    private final Map<String, String> ratingButtons = new HashMap<>();
    private final Map<String, String> modeNames = new HashMap<>();
    private final Map<String, String> oneKind = new HashMap<>(), manyKinds = new HashMap<>();

    private static Labels shared;

    static synchronized Labels of(Context context) {
        if (shared == null) {
            try (InputStream in = context.getAssets().open("labels.json")) {
                shared = read(in);
            } catch (IOException | JSONException e) {
                throw new IllegalStateException("The app is missing its labels", e);
            }
        }
        return shared;
    }

    static Labels read(InputStream in) throws IOException, JSONException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int n; (n = in.read(buffer)) > 0;) bytes.write(buffer, 0, n);
        return new Labels(new JSONObject(bytes.toString(StandardCharsets.UTF_8.name())));
    }

    private Labels(JSONObject table) throws JSONException {
        List<Deck> deckList = new ArrayList<>();
        JSONArray deckArray = table.getJSONArray("decks");
        for (int i = 0; i < deckArray.length(); i++) {
            JSONObject deck = deckArray.getJSONObject(i);
            List<String> modes = strings(deck.getJSONArray("modes"));
            deckList.add(new Deck(deck.getString("id"), deck.getString("name"), modes,
                deck.has("defaults") ? strings(deck.getJSONArray("defaults")) : modes));
        }
        decks = Collections.unmodifiableList(deckList);
        JSONObject nameCountry = table.getJSONObject("nameCountry");
        namePrompt = nameCountry.getString("prompt");
        namePlaceholder = nameCountry.getString("placeholder");
        JSONObject nameState = table.getJSONObject("nameState");
        statePrompt = nameState.getString("prompt");
        statePlaceholder = nameState.getString("placeholder");
        List<String> gameIds = new ArrayList<>();
        JSONArray gameArray = table.getJSONArray("games");
        for (int i = 0; i < gameArray.length(); i++) {
            JSONObject game = gameArray.getJSONObject(i);
            gameIds.add(game.getString("id"));
            gameNames.put(game.getString("id"), game.getString("name"));
        }
        games = Collections.unmodifiableList(gameIds);
        JSONObject names = table.getJSONObject("modeNames");
        for (var keys = names.keys(); keys.hasNext();) {
            String mode = keys.next();
            modeNames.put(mode, names.getString(mode));
        }
        List<String> all = new ArrayList<>(), selectable = new ArrayList<>();
        JSONArray kindArray = table.getJSONArray("kinds");
        for (int i = 0; i < kindArray.length(); i++) {
            JSONObject kind = kindArray.getJSONObject(i);
            String id = kind.getString("id");
            all.add(id);
            if (kind.getBoolean("selectable")) selectable.add(id);
            oneKind.put(id, kind.getString("one"));
            manyKinds.put(id, kind.getString("many"));
        }
        kinds = Collections.unmodifiableList(all);
        selectableKinds = Collections.unmodifiableList(selectable);
        ratingQuestion = table.getString("ratingQuestion");
        ratings = strings(table.getJSONArray("ratings"));
        JSONObject offers = table.getJSONObject("ratingOffers");
        for (var keys = offers.keys(); keys.hasNext();) {
            String kind = keys.next();
            JSONArray grades = offers.getJSONArray(kind);
            List<Integer> list = new ArrayList<>();
            for (int i = 0; i < grades.length(); i++) list.add(grades.getInt(i));
            ratingOffers.put(kind, Collections.unmodifiableList(list));
        }
        JSONObject buttons = table.getJSONObject("ratingButtons");
        for (var keys = buttons.keys(); keys.hasNext();) {
            String key = keys.next();
            ratingButtons.put(key, buttons.getString(key));
        }
    }

    private static List<String> strings(JSONArray array) throws JSONException {
        List<String> list = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) list.add(array.getString(i));
        return Collections.unmodifiableList(list);
    }

    /** The name of a question direction, such as Place → map for locate. */
    String mode(String id) { return modeNames.getOrDefault(id, id); }

    /** One place's type, such as Country. */
    String kindOne(String id) { return oneKind.getOrDefault(id, id); }

    /** A place type in a list of choices, such as Countries. */
    String kindMany(String id) { return manyKinds.getOrDefault(id, id); }
    /** A map game's name, from its ID in the games list. */
    String game(String id) { return gameNames.getOrDefault(id, id); }

    /**
     * The ratings, from 1 for Again to 4 for Easy, that an answer's result offers: Again alone after a
     * wrong or shown answer, Hard, Good, and Easy after a right one, Again, Hard, and Good after a
     * close spelling, and all four after a result without a grade, which the player judges.
     */
    List<Integer> ratingChoices(JSONObject result) {
        String kind = result.isNull("correct") ? "selfGraded" : result.optBoolean("spellingHint") ? "closeSpelling"
            : result.optBoolean("correct") && !result.optBoolean("revealed") ? "right" : "wrong";
        return ratingOffers.getOrDefault(kind, List.of(1, 2, 3, 4));
    }

    /**
     * The word on the button for rating {@code grade} when an answer offers {@code choices}: rating 1
     * reads Next as the only button and Missed among several.
     */
    String ratingButton(int grade, List<Integer> choices) {
        if (grade != 1) return rating(grade);
        return ratingButtons.getOrDefault(choices.size() == 1 ? "next" : "missed", rating(1));
    }

    /** The label of a rating from 1 (Again) to 4 (Easy), or an empty label for any other number. */
    String rating(int grade) { return grade >= 1 && grade <= ratings.size() ? ratings.get(grade - 1) : ""; }

    /** The deck with this id, or the first deck when no deck has it. */
    Deck deck(String id) {
        for (Deck deck : decks) if (deck.id().equals(id)) return deck;
        return decks.get(0);
    }
}
