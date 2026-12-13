package me.mhsb.geo;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** The app reads the decks, modes, place types and ratings from the labels.json it packages. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, manifest = Config.NONE)
public class LabelsTest {
    private static Labels packaged() throws Exception {
        // The build writes this file from server/card-modes.mjs and packages it with the app before the tests compile.
        try (FileInputStream in = new FileInputStream("build/generated/local-study/labels.json")) {
            return Labels.read(in);
        }
    }

    @Test
    public void decksComeInSettingsOrderWithTheirModes() throws Exception {
        Labels labels = packaged();
        List<String> ids = new ArrayList<>();
        for (Labels.Deck deck : labels.decks) ids.add(deck.id());
        assertEquals(Arrays.asList("geography", "outlines", "flags", "capitals", "populations", "vocabulary"), ids);
        assertEquals("Geography vocabulary", labels.decks.get(5).name());
        assertEquals(Arrays.asList("term", "define"), labels.decks.get(5).modes());
        assertEquals("capitals", labels.deck("capitals").id());
    }

    @Test
    public void modesPlaceTypesAndRatingsHaveTheWebsiteNames() throws Exception {
        Labels labels = packaged();
        assertEquals("Place → map", labels.mode("locate"));
        assertEquals("Territory / island", labels.kindOne("territory"));
        assertEquals("Territories / islands", labels.kindMany("territory"));
        assertEquals("country", labels.selectableKinds.get(0));
        assertFalse(labels.selectableKinds.contains("city"));
        assertEquals("Cities", labels.kindMany("city"));
        assertEquals("How well did you remember?", labels.ratingQuestion);
        assertEquals("Name the highlighted place", labels.namePrompt);
        assertEquals("Place name", labels.namePlaceholder);
        assertEquals("Name the highlighted US state", labels.statePrompt);
        assertEquals(Arrays.asList("continents", "states", "deserts", "ranges"), labels.games);
        assertEquals("Mountain ranges", labels.game("ranges"));
        assertEquals("Contiguous US states", labels.game("states"));
        assertEquals(Arrays.asList("Again", "Hard", "Good", "Easy"), labels.ratings);
        assertEquals("Easy", labels.rating(4));
    }

    @Test
    public void aRightAnswerOffersHardGoodAndEasyAndAWrongOrShownOneAgain() throws Exception {
        Labels labels = packaged();
        assertEquals(Arrays.asList(2, 3, 4), labels.ratingChoices(new JSONObject("{\"correct\":true}")));
        assertEquals(Arrays.asList(1), labels.ratingChoices(new JSONObject("{\"correct\":false}")));
        assertEquals(Arrays.asList(1), labels.ratingChoices(new JSONObject("{\"correct\":false,\"revealed\":true}")));
        assertEquals(Arrays.asList(1, 2, 3, 4), labels.ratingChoices(new JSONObject("{\"correct\":null}")));
        assertEquals(Arrays.asList(1, 2, 3), labels.ratingChoices(new JSONObject("{\"correct\":false,\"spellingHint\":true}")));
    }

    @Test
    public void ratingOneReadsNextAloneAndMissedAmongSeveral() throws Exception {
        Labels labels = packaged();
        assertEquals("Next", labels.ratingButton(1, Arrays.asList(1)));
        assertEquals("Missed", labels.ratingButton(1, Arrays.asList(1, 2, 3)));
        assertEquals("Missed", labels.ratingButton(1, Arrays.asList(1, 2, 3, 4)));
        assertEquals("Good", labels.ratingButton(3, Arrays.asList(2, 3, 4)));
    }

    @Test
    public void unknownIdsShowAsThemselves() throws Exception {
        Labels labels = packaged();
        assertEquals("glacier", labels.kindOne("glacier"));
        assertEquals("glacier", labels.kindMany("glacier"));
        assertEquals("borders", labels.mode("borders"));
        assertEquals("", labels.rating(0));
        assertEquals("geography", labels.deck("missing").id());
    }
}
