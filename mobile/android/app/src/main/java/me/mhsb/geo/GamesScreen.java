package me.mhsb.geo;

import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;

/** The games tab: the list of map games, and the game the player opened from it. Back, the
 *  games tab, and the "All games" button return to the list. */
final class GamesScreen {
    private final StudyActivity app;
    private final AtlasView map;
    private final ContinentScreen continents, states;
    private final PlaceScreen deserts, ranges;
    private String current = "";

    GamesScreen(StudyActivity app, AtlasView map) {
        this.app = app;
        this.map = map;
        continents = new ContinentScreen(app, map, this, "continents");
        states = new ContinentScreen(app, map, this, "states");
        deserts = new PlaceScreen(app, map, this, PlaceScreen.DESERTS);
        ranges = new PlaceScreen(app, map, this, PlaceScreen.RANGES);
    }

    /** Shows the list of games. */
    void open() {
        current = "";
        app.gameBack(false);
        app.resetPanel();
        app.message("");
        map.clearGame();
        Labels labels = Labels.of(app);
        for (String id : labels.games) {
            Button game = app.button(app.panel, labels.game(id) + "  ›", () -> play(id));
            game.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            ((LinearLayout.LayoutParams) game.getLayoutParams()).topMargin = app.dp(12);
        }
    }

    /** Whether the games tab shows the game with this ID, so a game that finishes loading after
     *  the player left it draws nothing. */
    boolean showing(String id) {
        return app.showing("games") && current.equals(id);
    }

    /** Whether a game is open on the games tab, so Back returns to the list. */
    boolean playing() {
        return app.showing("games") && !current.isEmpty();
    }

    /** Adds a button that returns to the list of games. */
    void backButton(LinearLayout parent) {
        LinearLayout row = app.row();
        Button back = app.button(row, "‹  All games", this::open);
        ((LinearLayout.LayoutParams) back.getLayoutParams()).setMarginStart(0);
        parent.addView(row);
    }

    private void play(String id) {
        current = id;
        app.gameBack(true);
        switch (id) {
            case "continents" -> continents.open();
            case "states" -> states.open();
            case "deserts" -> deserts.open();
            case "ranges" -> ranges.open();
            default -> open();
        }
    }
}
