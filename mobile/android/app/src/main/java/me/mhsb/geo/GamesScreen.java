package me.mhsb.geo;

import android.widget.Button;
import android.widget.LinearLayout;

/** The games tab: the list of map games, and the game the player opened from it. Tapping the
 *  games tab again returns to the list. */
final class GamesScreen {
    private final StudyActivity app;
    private final AtlasView map;
    private final ContinentScreen continents, states;
    private final DesertScreen deserts;
    private String current = "";

    GamesScreen(StudyActivity app, AtlasView map) {
        this.app = app;
        this.map = map;
        continents = new ContinentScreen(app, map, this, "continents");
        states = new ContinentScreen(app, map, this, "states");
        deserts = new DesertScreen(app, map, this);
    }

    /** Shows the list of games. */
    void open() {
        current = "";
        app.resetPanel();
        app.message("");
        map.clearGame();
        Labels labels = Labels.of(app);
        for (String id : labels.games) {
            Button game = app.button(app.panel, labels.game(id) + "  ›", () -> play(id));
            LinearLayout.LayoutParams spacing = (LinearLayout.LayoutParams) game.getLayoutParams();
            spacing.setMarginStart(0);
            spacing.topMargin = app.dp(12);
        }
    }

    /** Whether the games tab shows the game with this ID, so a game that finishes loading after
     *  the player left it draws nothing. */
    boolean showing(String id) {
        return app.showing("games") && current.equals(id);
    }

    /** Adds a button that returns to the list of games. */
    void backButton(LinearLayout parent) {
        Button back = app.button(parent, "‹  All games", this::open);
        ((LinearLayout.LayoutParams) back.getLayoutParams()).setMarginStart(0);
    }

    private void play(String id) {
        current = id;
        switch (id) {
            case "continents" -> continents.open();
            case "states" -> states.open();
            case "deserts" -> deserts.open();
            default -> open();
        }
    }
}
