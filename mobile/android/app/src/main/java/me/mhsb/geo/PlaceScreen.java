package me.mhsb.geo;

import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.SpannableStringBuilder;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.*;
import org.json.*;

/** The deserts and mountain ranges games: the player picks a place's name from the list and taps
 *  its place on the map. A tap on another place names that place, and the picked name stays
 *  picked for another try. Places overlap, so the answer lists every place under the tap. */
final class PlaceScreen {
    /** A game's ID in the games list, its route, the reply field that lists its places, the answer
     *  field that names the picked place, and the words for one and for several of its places. */
    record Kind(String id, String route, String list, String pick, String one, String many) {}
    static final Kind DESERTS = new Kind("deserts", "desert-game", "deserts", "desertId", "desert", "deserts");
    static final Kind RANGES = new Kind("ranges", "range-game", "ranges", "rangeId", "range", "ranges");
    private static final int PICKED_ROW = 0xfff7eddb;
    private final StudyActivity app;
    private final AtlasView map;
    private final GamesScreen games;
    private final Kind kind;
    private final Map<String,JSONObject> places = new LinkedHashMap<>();
    private Set<String> placed = new HashSet<>();
    private String round = "", picked = "", wrong = "";
    private int total;
    private boolean complete, revealed;

    PlaceScreen(StudyActivity app, AtlasView map, GamesScreen games, Kind kind) {
        this.app = app; this.map = map; this.games = games; this.kind = kind;
    }

    void open() {
        load();
    }

    private void load() {
        app.retry(Labels.of(app).game(kind.id()), this::load);
        map.clearGame();
        record Loaded(JSONObject response, List<AtlasView.Country> shapes) {}
        Loaded[] loaded = new Loaded[1];
        app.work(() -> {
            JSONObject response = app.readGame(kind.route());
            loaded[0] = new Loaded(response, AtlasView.prepareCountries(response.getJSONArray(kind.list())));
        }, () -> {
            if (!games.showing(kind.id())) return;
            JSONObject response = loaded[0].response();
            map.setCountries(loaded[0].shapes());
            places.clear();
            JSONArray list = response.optJSONArray(kind.list());
            for (int i = 0; i < list.length(); i++) places.put(list.optJSONObject(i).optString("id"), list.optJSONObject(i));
            // The server sends the game's frame: west, south, east and north, in degrees.
            JSONArray bounds = response.optJSONArray("bounds");
            if (bounds != null && bounds.length() == 4)
                map.fitGameRegion(new int[]{bounds.optInt(0), bounds.optInt(1), bounds.optInt(2), bounds.optInt(3)});
            picked = ""; wrong = ""; revealed = false;
            update(response);
        });
    }

    private void update(JSONObject progress) {
        round = progress.optString("round");
        total = progress.optInt("total");
        complete = progress.optBoolean("complete");
        placed = new HashSet<>();
        JSONArray ids = progress.optJSONArray("placed");
        for (int i = 0; i < ids.length(); i++) placed.add(ids.optString(i));
        if (complete) picked = "";
        render();
    }

    private String name(String id) {
        JSONObject place = places.get(id);
        return place == null ? id : place.optString("name");
    }

    /** Names a place on the map. */
    private void label(String id) {
        JSONArray center = places.get(id).optJSONArray("center");
        map.showLabel(name(id), center.optDouble(0), center.optDouble(1));
    }

    /** Names a place on the map without picking it. */
    private void show(String id) {
        wrong = "";
        map.gameProgress(placed, "");
        label(id);
    }

    private void pick(String id) {
        if (revealed || complete) {
            show(id);
            return;
        }
        picked = picked.equals(id) ? "" : id;
        wrong = "";
        render();
    }

    private void tap(List<String> ids) {
        if (ids.isEmpty()) return;
        if (picked.isEmpty() || revealed || complete) {
            String known = null;
            for (String id : ids) if (revealed || placed.contains(id)) { known = id; break; }
            wrong = "";
            map.gameProgress(placed, "");
            if (known != null) label(known); else map.clearLabel();
            app.message(known != null || revealed || complete ? "" : "Pick a name from the list first.");
            return;
        }
        String place = picked;
        app.request(kind.route() + "/answer", "POST",
            StudyActivity.obj("round", round, kind.pick(), place, "placeIds", new JSONArray(ids)), r -> {
                boolean correct = r.optBoolean("correct");
                String tapped = ids.get(0);
                for (String id : ids) if (!placed.contains(id)) { tapped = id; break; }
                if (correct) picked = "";
                wrong = correct ? "" : tapped;
                update(r);
                label(correct ? place : tapped);
                app.message(correct ? name(place) + " placed." : "You tapped " + name(tapped) + ". Try another " + kind.one() + ".");
            });
    }

    private void restart() {
        app.request(kind.route() + "/restart", "POST", StudyActivity.obj("round", round), r -> {
            revealed = false; picked = ""; wrong = "";
            update(r);
        });
    }

    private void render() {
        app.resetPanel();
        app.message("");
        map.gameProgress(placed, wrong);
        map.clearLabel();
        map.onTap = (x, y) -> { if (!app.isWorking()) tap(map.pickAll(x, y)); };
        LinearLayout header = app.row();
        LinearLayout column = app.column();
        header.addView(column, new LinearLayout.LayoutParams(0, -2, 1));
        games.backButton(column);
        column.addView(app.label(Labels.of(app).game(kind.id()), 22, true));
        LinearLayout controls = app.row();
        controls.setBaselineAligned(false);
        controls.setPadding(0, app.dp(4), 0, 0);
        column.addView(controls);
        app.button(controls, "Restart", () -> {
            if (placed.isEmpty()) restart();
            else new AlertDialog.Builder(app).setMessage("Clear your placed " + kind.many() + "?")
                .setNegativeButton("Cancel", null).setPositiveButton("Restart", (d, w) -> restart()).show();
        });
        ((LinearLayout.LayoutParams) controls.getChildAt(0).getLayoutParams()).setMarginStart(0);
        TextView count = app.label(placed.size() + " of " + total + " placed", 16, true);
        count.setPadding(0, app.dp(8), 0, app.dp(2));
        column.addView(count);
        header.addView(legend());
        app.panel.addView(header);
        if (complete) app.panel.addView(app.label("All " + kind.many() + " placed", 20, true));
        else if (!revealed) {
            TextView prompt = app.label("", 18, false);
            if (picked.isEmpty()) prompt.setText("Pick a name, then tap its " + kind.one() + " on the map.");
            else {
                SpannableStringBuilder text = new SpannableStringBuilder("Tap ");
                int start = text.length();
                text.append(name(picked));
                text.setSpan(new StyleSpan(Typeface.BOLD), start, text.length(), 0);
                prompt.setText(text.append(" on the map."));
            }
            prompt.setPadding(0, app.dp(8), 0, app.dp(4));
            app.panel.addView(prompt);
        }
        if (!complete) {
            LinearLayout actions = app.row();
            app.button(actions, revealed ? "Hide answers" : "Reveal remaining", () -> {
                revealed = !revealed; picked = ""; wrong = "";
                render();
            });
            LinearLayout.LayoutParams share = new LinearLayout.LayoutParams(0, -2, 1);
            share.topMargin = app.dp(8);
            actions.getChildAt(0).setLayoutParams(share);
            app.panel.addView(actions);
        }
        List<JSONObject> remaining = new ArrayList<>(), done = new ArrayList<>();
        for (JSONObject place : places.values()) (placed.contains(place.optString("id")) ? done : remaining).add(place);
        Comparator<JSONObject> byName = Comparator.comparing(d -> d.optString("name"));
        remaining.sort(byName);
        done.sort(byName);
        if (!complete) nameList(revealed ? "Remaining " + kind.many() : "Names to place", remaining, this::pick);
        if (!done.isEmpty()) nameList("Placed", done, this::show);
    }

    private TextView legend() {
        SpannableStringBuilder key = new SpannableStringBuilder();
        if (placed.size() < total) swatch(key, AtlasView.GAME_EDGE, revealed ? "Not placed" : "To place");
        if (!wrong.isEmpty()) swatch(key, AtlasView.PICKED_EDGE, "Your tap");
        if (!placed.isEmpty()) swatch(key, AtlasView.NAMED_EDGE, "Placed");
        TextView view = app.label("", 13, false);
        view.setText(key);
        view.setGravity(Gravity.START);
        view.setLineSpacing(app.dp(2), 1);
        view.setPadding(app.dp(12), app.dp(8), 0, 0);
        return view;
    }

    private static void swatch(SpannableStringBuilder key, int color, String name) {
        if (key.length() > 0) key.append('\n');
        int start = key.length();
        key.append("●  ").append(name);
        key.setSpan(new ForegroundColorSpan(color), start, start + 1, 0);
    }

    private void nameList(String title, List<JSONObject> rows, java.util.function.Consumer<String> choose) {
        SpannableStringBuilder heading = new SpannableStringBuilder(title + "  ");
        int start = heading.length();
        heading.append(String.valueOf(rows.size()));
        heading.setSpan(new ForegroundColorSpan(StudyActivity.MUTED), start, heading.length(), 0);
        TextView label = app.label("", 17, true);
        label.setText(heading);
        label.setPadding(0, app.dp(18), 0, app.dp(6));
        app.panel.addView(label);
        for (JSONObject place : rows) {
            String id = place.optString("id");
            View rule = new View(app);
            rule.setBackgroundColor(StudyActivity.LINE);
            app.panel.addView(rule, -1, app.dp(1));
            TextView row = app.label(place.optString("name"), 16, false);
            boolean chosen = id.equals(picked);
            row.setTextColor(StudyActivity.INK);
            row.setMinHeight(app.dp(44));
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(app.dp(8), app.dp(6), app.dp(8), app.dp(6));
            row.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c),
                new ColorDrawable(chosen ? PICKED_ROW : StudyActivity.PAPER), null));
            row.setTypeface(null, chosen ? Typeface.BOLD : Typeface.NORMAL);
            row.setSelected(chosen);
            row.setOnClickListener(v -> { if (!app.isWorking()) choose.accept(id); });
            app.panel.addView(row);
        }
    }
}
