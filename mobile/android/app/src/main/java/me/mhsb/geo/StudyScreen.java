package me.mhsb.geo;

import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The study tab: shows the current question from the collection on this phone and its answer,
 * and checks and rates it. A signed-in account's ratings reach the server in the background.
 */
final class StudyScreen {
    // About the website's closest zoom for a place shown with its surroundings.
    private static final float IDENTIFY_ZOOM = 20;
    private final StudyActivity app;
    private final AtlasView map;
    private final String shuffle = UUID.randomUUID().toString();
    private EditText entry;
    private Button check;
    JSONObject session = new JSONObject(), stats = new JSONObject();
    private JSONObject preview, preparedNext;
    JSONObject queuedCheck;
    private String preparedFor;
    private long previewShownAt;
    JSONArray pins = new JSONArray();
    // A line question's drawn strokes, each a list of longitude and latitude pairs.
    JSONArray strokes = new JSONArray();
    // The countries tapped on a desert's countries card, for the question with this token.
    private final List<String> tapped = new ArrayList<>();
    private String tappedFor = "";
    String draft = "";
    private JSONObject answerShown;

    StudyScreen(StudyActivity app, AtlasView map) {
        this.app = app;
        this.map = map;
    }

    /** Shows the study state read from the phone when the activity starts. */
    void load(boolean dropDraft, JSONObject stored, JSONObject totals) {
        if (dropDraft) {
            draft = "";
            pins = new JSONArray();
            strokes = new JSONArray();
        }
        session = stored;
        stats = totals;
        JSONObject current = visibleQuestion();
        if (current.has("pins"))
            pins = current.optJSONArray("pins");
        if (current.has("strokes"))
            strokes = current.optJSONArray("strokes");
    }
    void open() {
        if (visibleQuestion().has("card"))
            renderStudy(true);
        else
            refresh();
    }
    /** After work fails, drops the next card shown early during a rating, or keeps the typed answer. */
    void keepAfterFailure() {
        if (preview != null) {
            preview = queuedCheck = null;
            pins = session.optJSONArray("pins");
            if (pins == null) pins = new JSONArray();
            strokes = session.optJSONArray("strokes");
            if (strokes == null) strokes = new JSONArray();
            draft = "";
        } else if (app.showing("study")) rememberDraft();
    }
    /** Forgets the answer controls when the side panel is cleared. */
    void clearControls() {
        entry = null;
        check = null;
    }
    /** Whether the question's check button takes a tap, for the copy of it on the map. */
    boolean checkEnabled() {
        return check != null && check.isEnabled() && queuedCheck == null;
    }
    /** Whether a tap on the map's check button checks the answer. */
    boolean canCheck() {
        return !(check == null || !check.isEnabled() || (app.isWorking() && preview == null) || queuedCheck != null);
    }
    private void countLabel(LinearLayout row, String text, int color) {
        SpannableString value = new SpannableString("●  " + text);
        value.setSpan(new ForegroundColorSpan(color), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        TextView label = app.label("",13,false);
        label.setText(value);
        label.setPadding(0,app.dp(6),app.dp(14),app.dp(8));
        row.addView(label);
    }
    void rememberDraft() {
        if (entry != null)
            draft = entry.getText().toString();
    }
    void reset() {
        session = new JSONObject(); stats = new JSONObject();
        preview = queuedCheck = null;
        draft = "";
        pins = new JSONArray();
        strokes = new JSONArray();
    }
    JSONObject visibleQuestion() {
        return preview == null ? session : preview;
    }
    /** Says how many of this phone's ratings the server kept another device's schedule for. */
    void reportOverlaps(int count) {
        if (count > 0) app.message("Ratings synced. Another device's schedule was kept for " + count + (count==1 ? " card." : " cards."));
    }
    /** Finishes a Check or rating that was interrupted, and reloads the totals. */
    void syncStudy() {
        app.message("");
        boolean pending = session.has("pendingCheck") || session.has("rating");
        String visibleToken = visibleQuestion().optString("token");
        app.work(() -> {
            // Always reload after authorization: newly selected accounts have their own drafts.
            JSONObject stored = app.db.state("session");
            if (stored.has("card") && !session.has("card")) {
                app.ui(() -> {session = stored; app.syncRequested = true;});
                return;
            }
            if (session.has("rating")) saveRating();
            else {
                if (session.has("pendingCheck")) completeCheck(session);
                loadStats();
            }
        }, () -> {
            if (app.showing("study")) {
                boolean changed = !visibleToken.equals(visibleQuestion().optString("token"));
                if (changed || !visibleQuestion().has("card") || pending || app.syncRequested) renderStudy(changed || pending || app.syncRequested);
            } else if (!app.showing("browse")) {
                app.openTab();
            }
        });
    }
    /** Shows the totals again after the account's changes from other devices arrived. */
    void afterAccountSync() {
        if (!app.isWorking() && app.showing("study") && !visibleQuestion().has("card")) refresh();
    }
    private void refresh() {
        renderStudy(true);
        app.work(this::loadStats, () -> renderStudy(false));
    }
    private void loadStats() throws Exception {
        JSONObject response = app.db.api("stats", null);
        app.db.save("stats", response);
        app.ui(() -> stats = response);
    }
    private void next() {
        app.keyboardOff();
        app.message("Loading card…");
        app.work(
            ()
                -> {
                JSONObject q = app.db.api("study/next", StudyActivity.obj("shuffle", shuffle, "offline", true));
                if (q.optJSONObject("card") == null) {
                    app.db.clearSession();
                    q = new JSONObject();
                } else
                    app.db.save("session", q.put("receivedAt", System.currentTimeMillis()));
                JSONObject loaded = q;
                app.ui(() -> {
                    session = loaded;
                    draft = "";
                    pins = new JSONArray();
                    strokes = new JSONArray();
                });
            },
            () -> {
                if (session.has("card"))
                    renderStudy(true);
                else
                    refresh();
            });
    }
    void renderStudy(boolean frame) {
        JSONObject visible = visibleQuestion();
        JSONObject card = visible.optJSONObject("card"), result = visible.optJSONObject("result");
        String mode = card == null ? "" : card.optString("mode");
        boolean locating = mode.equals("locate"), identify = mode.equals("identify"), countries = mode.equals("countries");
        if (!visible.optString("token").equals(tappedFor)) {
            tapped.clear();
            tappedFor = visible.optString("token");
        }
        app.resetPanel(locating || identify || countries);
        if (card == null) {
            app.setMapVisible(true);
            app.geometry(null, null, AtlasView.GREEN);
            map.setPins(new JSONArray());
            if (frame)
                map.frame(null, null);
            LinearLayout heading = app.row();
            heading.setGravity(Gravity.CENTER_VERTICAL);
            app.panel.addView(heading);
            heading.addView(app.label("study", 23, true), app.weight());
            if (app.db.firstPullPending()) {
                // A fresh copy of the catalog would show the account's cards as new.
                app.panel.addView(app.label("Loading your study progress from your account…", 16, false));
                app.button(app.panel, "Try again", () -> app.syncAccount(true));
                return;
            }
            JSONObject counts = stats.optJSONObject("counts");
            if (counts != null) {
                heading.addView(app.label(stats.optInt("today") + " reviewed today", 13, false));
                LinearLayout counters = app.row();
                app.panel.addView(counters);
                countLabel(counters, counts.optInt("new") + " new", 0xff6084a0);
                countLabel(counters, counts.optInt("learning") + " learning", 0xffb67d45);
                countLabel(counters, counts.optInt("review") + " due", 0xff648a71);
            }
            if (counts == null
                || counts.optInt("new") + counts.optInt("learning") + counts.optInt("review") > 0)
                app.primary(app.button(app.panel, "Start studying", this::next));
            else
                app.panel.addView(app.label("All caught up", 19, true));
            if (app.db.studiesAccount()) app.button(app.panel, "Sync", () -> app.syncAccount(true));
            return;
        }
        boolean trace = card.optBoolean("trace");
        app.setMapVisible(locating || identify || countries);
        JSONObject place = result == null ? card : result.optJSONObject("place");
        JSONObject shape = place.optJSONObject("geometry");
        if (result != null && result.optBoolean("reuseQuestionGeometry"))
            shape = questionGeometry(visible);
        // A countries card draws its desert dashed over the countries instead.
        app.geometry(countries ? null : shape, countries ? null : place.optJSONArray("center"),
            result == null || result.optBoolean("selfGrade") || result.optBoolean("correct") ? AtlasView.GREEN : AtlasView.RED);
        boolean targetShown = result != null && locating && !trace;
        map.setTarget(targetShown ? place.optJSONArray("center") : null, targetShown ? place.optDouble("pinRadiusKm", 0) : 0);
        JSONArray bounds = card.optJSONArray("mapBounds");
        if (frame && identify && bounds == null) map.fitPlace(card.optJSONArray("center"), IDENTIFY_ZOOM);
        else if (frame) map.frame(card.optJSONArray("center"), bounds);
        if (countries) {
            map.showCountries(card.optJSONArray("countryChoices"));
            map.setCountryTones(countryTones(result));
            map.setOverlay(result == null ? null : shape);
            if (frame) map.fitGameRegion(card.optJSONArray("mapBounds"));
        } else map.clearCardCountries();
        map.setPins(trace ? new JSONArray() : pins);
        map.setStrokes(trace ? strokes : null);
        map.setTraceResult(trace && result != null ? result.optJSONObject("trace") : null);
        if (result == null) answerShown = null;
        else if (result != answerShown) {
            // The answer keeps the player's view unless the answer or the pin is cut off.
            answerShown = result;
            map.showAnswer();
        }
        if (visible.has("rating")) {
            app.panel.addView(app.label("Rating saved on this phone", 20, true));
            app.button(app.panel, "Sync rating", this::sendRating);
            app.button(app.panel, "Discard unsynced rating",
                ()
                    -> new AlertDialog.Builder(app)
                        .setMessage("Discard this rating from this phone?")
                        .setNegativeButton("Keep rating", null)
                        .setPositiveButton("Discard", (dialog, which) -> end())
                        .show());
            return;
        }
        if (visible.has("pendingCheck") && result == null) {
            app.panel.addView(app.label("Answer saved on this phone", 20, true));
            app.button(app.panel, "Sync answer", this::syncAnswer);
            app.button(app.panel, "End session", () -> new AlertDialog.Builder(app)
                .setMessage("Discard this unsynced answer?").setNegativeButton("Keep answer", null)
                .setPositiveButton("Discard", (d,w) -> end()).show());
            return;
        }
        if (result != null) {
            JSONObject population = result.optJSONObject("population");
            // An answer without a title (a saved solution shown before sync, or a question an older
            // version of the app downloaded) shows the place's name.
            app.panel.addView(app.label(result.isNull("title") ? place.optString("name") : result.optString("title"), 23, true));
            String note = text(result, "note"), flag = text(result, "flag");
            if (!note.isEmpty()) app.panel.addView(app.label(note, 16, false));
            if (mode.equals("outline")) app.panel.addView(DeckVisuals.outline(app,card.optJSONObject("outline")), -1, app.dp(200));
            if (!flag.isEmpty()) app.panel.addView(DeckVisuals.flag(app,flag,"Correct flag"),-1,app.dp(120));
            if (mode.equals("define") || mode.equals("term")) app.panel.addView(app.label(place.optString("info"),16,false));
            if (!result.optString("example").isEmpty()) app.panel.addView(app.label(result.optString("example"),16,false));
            if (population != null) app.panel.addView(app.label(population.optString("cue"),16,false));
            app.panel.addView(app.label(result.optString("message"), 16, false));
            if (countries) {
                String kind = place.optString("kind"), line = kind.equals("river") || kind.equals("range") ? kind : "desert";
                String where = line.equals("river") ? "along the river" : "in the " + line;
                app.panel.addView(app.label("Map: green " + where + ", pale red missed, red not " + where + ", dashed line the " + line + ".", 13, false));
            }
            if (trace && result.optJSONObject("trace") != null)
                app.panel.addView(app.label("Map: brown your line, yellow too far apart"
                    + (result.optJSONObject("trace").has("crest") ? ", dotted line the crest." : "."), 13, false));
            Labels labels = Labels.of(app);
            app.panel.addView(app.label(labels.ratingQuestion, 13, false));
            LinearLayout ratings = null;
            int[] fills = {0xfffbf7f3,0xfffbfaf4,0xfff3f7f0,0xfff2f7f7};
            int[] inks = {0xff915e45,0xff79633a,0xff426c4b,0xff456e74};
            JSONArray intervals = result.optJSONArray("intervals");
            for (int i = 0; i < 4; i++) {
                if (i % 2 == 0) { ratings = app.row(); app.panel.addView(ratings); }
                int grade = i + 1;
                JSONObject interval = intervals == null ? null : intervals.optJSONObject(i);
                String name = labels.rating(grade);
                Button b = app.button(ratings, interval == null ? name : name + "\n" + formatInterval(interval), () -> rate(grade));
                app.styleButton(b, fills[i], StudyActivity.LINE, inks[i]);
                b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
                LinearLayout.LayoutParams cell = app.weight();
                cell.setMargins(i%2==0?0:app.dp(4),app.dp(4),i%2==0?app.dp(4):0,0);
                b.setLayoutParams(cell);
            }
            if (!result.has("prepared")) prepareNext(visible.optString("token"));
            return;
        }
        // The question's subject sits above its heading: an outline, a flag, a name or a definition.
        switch (mode) {
            case "outline": app.panel.addView(DeckVisuals.outline(app,card.optJSONObject("outline")),-1,app.dp(260)); break;
            case "fromFlag": app.panel.addView(DeckVisuals.flag(app,card.optString("flag"),"Flag to identify"),-1,app.dp(180)); break;
            case "capital", "define": app.panel.addView(app.label(card.optString("name"),28,true)); break;
            case "fromCapital": app.panel.addView(app.label(card.optString("capital"),28,true)); break;
            case "term": app.panel.addView(app.label(card.optString("definition"),20,true)); break;
            case "population":
                app.panel.addView(app.label(card.optString("name") + ", " + card.optString("country"),28,true));
                app.panel.addView(app.label(card.optString("area") + " · " + card.optInt("year"),14,false));
                break;
            default: break;
        }
        LinearLayout heading = app.row();
        heading.setGravity(Gravity.CENTER_VERTICAL);
        app.panel.addView(heading);
        // A question an older version of the app downloaded has no heading, so the heading stays empty.
        heading.addView(app.label(text(card, "prompt"), 20, true), app.weight());
        addQuestionMenu(heading, trace);
        // Pin and trace questions keep their short map guidance beside the check button instead.
        String instructions = text(card, "instructions");
        if (!locating && !instructions.isEmpty()) app.panel.addView(app.label(instructions,15,false));
        if (!card.optString("hint").isEmpty()) app.panel.addView(app.label(card.optString("hint"),16,false));
        if (!card.optString("example").isEmpty()) app.panel.addView(app.label(card.optString("example"),16,false));
        boolean choice = mode.equals("flag") || mode.equals("define");
        LinearLayout answerRow = app.row();
        answerRow.setGravity(Gravity.CENTER_VERTICAL | Gravity.END);
        String checkLabel = card.optString("check", "Check");
        check = app.immediateButton(answerRow, checkLabel, () -> check(false));
        check.setContentDescription(checkLabel);
        check.setMinimumHeight(app.dp(48));
        StateListDrawable checkSurface = new StateListDrawable();
        checkSurface.addState(new int[]{-android.R.attr.state_enabled}, app.surface(0xfff1f2f0,StudyActivity.LINE,8));
        checkSurface.addState(new int[]{}, app.surface(StudyActivity.ACCENT,StudyActivity.ACCENT,8));
        check.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff),checkSurface,null));
        check.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled},{}},new int[]{StudyActivity.MUTED,StudyActivity.PAPER}));
        LinearLayout.LayoutParams checkLayout = new LinearLayout.LayoutParams(-2,-2);
        checkLayout.setMarginStart(app.dp(8));
        check.setLayoutParams(checkLayout);
        check.setEnabled(locating ? (trace ? strokes.length() > 0 : pins.length() > 0) : countries ? !tapped.isEmpty() : !draft.trim().isEmpty());
        if (locating || countries) app.showMapCheck(checkLabel);
        if (choice) {
            JSONArray options = card.optJSONArray(mode.equals("flag") ? "choices" : "definitions");
            RadioGroup group = new RadioGroup(app);
            app.panel.addView(group);
            for (int i=0;i<options.length();i++) {
                RadioButton option = new RadioButton(app);
                String value;
                if (mode.equals("flag")) {
                    JSONObject flag = options.optJSONObject(i);
                    value = flag.optString("id");
                    ImageView image = DeckVisuals.flag(app,flag.optString("flag"),"Flag " + (i+1));
                    group.addView(image,-1,app.dp(64));
                    image.setOnClickListener(v->option.setChecked(true));
                    option.setText("Flag " + (i+1));
                } else {
                    value = options.optString(i);
                    option.setText(value);
                }
                group.addView(option);
                option.setChecked(value.equals(draft));
                option.setOnCheckedChangeListener((b,on)->{ if (on) { draft=value; check.setEnabled(true); } });
            }
        } else if (countries) {
            TextView chosen = app.label(tappedNames(card), 15, false);
            answerRow.addView(chosen, 0, app.weight());
            map.onTap = (x, y) -> {
                if ((app.isWorking() && preview == null) || queuedCheck != null) return;
                String id = map.pickCountry(x, y, true);
                if (id == null) return;
                if (!tapped.remove(id)) tapped.add(id);
                map.setCountryTones(countryTones(null));
                chosen.setText(tappedNames(card));
                check.setEnabled(!tapped.isEmpty());
                app.updateMapCheck();
            };
        } else if (locating && trace) {
            TextView guidance = app.label(strokeGuidance(), 15, false);
            answerRow.addView(guidance, 0, app.weight());
            Button undo = app.immediateButton(answerRow, "Undo", () -> {
                if ((app.isWorking() && preview == null) || queuedCheck != null || strokes.length() == 0) return;
                strokes.remove(strokes.length() - 1);
                drawnLineChanged(guidance);
            });
            answerRow.removeView(undo);
            LinearLayout.LayoutParams undoLayout = new LinearLayout.LayoutParams(-2, -2);
            undoLayout.setMarginStart(app.dp(8));
            answerRow.addView(undo, 1, undoLayout);
            undo.setVisibility(strokes.length() > 0 ? View.VISIBLE : View.GONE);
            map.onStroke = points -> {
                if ((app.isWorking() && preview == null) || queuedCheck != null) return;
                // The grader takes up to 1000 points in all.
                int total = points.length();
                for (int i = 0; i < strokes.length(); i++) total += strokes.optJSONArray(i).length();
                if (total > 1000) {
                    guidance.setText("This line has too many points. Undo a stroke.");
                    return;
                }
                strokes.put(points);
                drawnLineChanged(guidance);
            };
        } else if (locating) {
            TextView guidance = app.label(pins.length() == 0 ? "Tap the map to place a pin" : "Drag to adjust",15,false);
            answerRow.addView(guidance, 0, app.weight());
            map.onTap = (x, y) -> {
                if ((app.isWorking() && preview == null) || queuedCheck != null) return;
                pins = new JSONArray();
                pins.put(new JSONArray(java.util.Arrays.asList(x, y)));
                map.setPins(pins);
                guidance.setText("Drag to adjust");
                check.setEnabled(true);
                app.updateMapCheck();
            };
            map.onMovePin = (index, x, y) -> {
                if ((app.isWorking() && preview == null) || queuedCheck != null || index >= pins.length()) return;
                try {
                    pins.put(index, new JSONArray(java.util.Arrays.asList(x, y)));
                } catch (JSONException e) {
                    throw new IllegalStateException(e);
                }
                map.postInvalidateOnAnimation();
            };
        } else {
            entry = app.answerField(text(card, "placeholder"));
            entry.setText(draft);
            answerRow.addView(entry, 0, app.weight());
            Button submit = check;
            entry.addTextChangedListener(new android.text.TextWatcher() {
                public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
                public void onTextChanged(CharSequence s,int start,int before,int count) {
                    submit.setEnabled(queuedCheck == null && !s.toString().trim().isEmpty());
                }
                public void afterTextChanged(android.text.Editable s) {}
            });
            entry.setOnEditorActionListener((v, action, e) -> {
                if (submit.isEnabled()) check(false);
                return true;
            });
        }
        app.panel.addView(answerRow);
    }
    /** How to draw a line, or how to go on once a stroke is drawn. */
    private String strokeGuidance() {
        return strokes.length() == 0 ? "Draw with one finger. Move the map with two." : "Draw more, or undo the last stroke.";
    }
    /** Shows the drawn line after a stroke is added or undone, with the guidance, Undo and Check to match. */
    private void drawnLineChanged(TextView guidance) {
        map.setStrokes(strokes);
        guidance.setText(strokeGuidance());
        View undo = ((LinearLayout) guidance.getParent()).getChildAt(1);
        undo.setVisibility(strokes.length() > 0 ? View.VISIBLE : View.GONE);
        check.setEnabled(strokes.length() > 0);
        app.updateMapCheck();
    }
    /** The tapped countries' names, or how to answer when none is tapped. */
    private String tappedNames(JSONObject card) {
        if (tapped.isEmpty()) return "Tap the countries on the map";
        JSONArray choices = card.optJSONArray("countryChoices");
        List<String> names = new ArrayList<>();
        for (String id : tapped) {
            String name = id;
            for (int i = 0; choices != null && i < choices.length(); i++)
                if (id.equals(choices.optJSONObject(i).optString("id"))) name = choices.optJSONObject(i).optString("name");
            names.add(name);
        }
        return String.join(", ", names);
    }
    /**
     * The colour of each country on a countries card: the tapped ones before the check, and after
     * it the desert's countries as right or missed and other tapped countries as right or wrong.
     */
    private Map<String, Integer> countryTones(JSONObject result) {
        Map<String, Integer> tones = new HashMap<>();
        if (result == null) {
            for (String id : tapped) tones.put(id, AtlasView.TAPPED);
            return tones;
        }
        JSONObject checked = result.optJSONObject("countries"), place = result.optJSONObject("place");
        if (checked == null) {
            // A revealed answer shows the desert's countries.
            JSONArray required = place == null ? null : place.optJSONArray("countries");
            for (int i = 0; required != null && i < required.length(); i++) tones.put(required.optString(i), AtlasView.RIGHT);
            return tones;
        }
        List<String> required = strings(checked.optJSONArray("required")), missing = strings(checked.optJSONArray("missing")),
            accepted = strings(checked.optJSONArray("accepted"));
        for (String id : required) tones.put(id, missing.contains(id) ? AtlasView.MISSED : AtlasView.RIGHT);
        for (String id : strings(checked.optJSONArray("tapped")))
            if (!required.contains(id)) tones.put(id, accepted.contains(id) ? AtlasView.RIGHT : AtlasView.WRONG);
        return tones;
    }
    private static List<String> strings(JSONArray values) {
        List<String> list = new ArrayList<>();
        for (int i = 0; values != null && i < values.length(); i++) list.add(values.optString(i));
        return list;
    }
    /** A reply's text, or an empty text when the reply leaves it out or sends null. */
    private static String text(JSONObject reply, String key) {
        return reply.isNull(key) ? "" : reply.optString(key);
    }
    private void addQuestionMenu(LinearLayout heading, boolean trace) {
        Button more = app.actionButton(heading, "⋮", anchor -> {
            PopupMenu menu = new PopupMenu(app, anchor);
            menu.getMenu().add("Show answer").setOnMenuItemClickListener(item -> { check(true); return true; });
            if (trace && strokes.length() > 0) menu.getMenu().add("Clear line").setOnMenuItemClickListener(item -> {
                if ((!app.isWorking() || preview != null) && queuedCheck == null) {
                    strokes = new JSONArray();
                    renderStudy(false);
                }
                return true;
            });
            menu.getMenu().add("End session").setOnMenuItemClickListener(item -> {
                if (!app.isWorking() && queuedCheck == null) new AlertDialog.Builder(app).setMessage("End this session?")
                    .setNegativeButton("Keep studying", null).setPositiveButton("End session", (d,w) -> end()).show();
                return true;
            });
            menu.show();
        });
        more.setContentDescription("Study options");
        more.setTextSize(22);
        more.setLayoutParams(new LinearLayout.LayoutParams(app.dp(48),app.dp(48)));
        more.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), null, null));
    }
    private String formatInterval(JSONObject i) {
        if (!i.isNull("days"))
            return i.optInt("days") + " d";
        int seconds = i.optInt("seconds");
        return seconds < 60 ? seconds + " s" : Math.round(seconds / 60f) + " min";
    }
    private void end() {
        app.work(() -> app.db.clearSession(), () -> {
            session = new JSONObject();
            pins = new JSONArray();
            strokes = new JSONArray();
            draft = "";
            refresh();
        });
    }
    void check(boolean reveal) {
        if ((app.isWorking() && preview == null) || queuedCheck != null) return;
        JSONObject visible = visibleQuestion();
        rememberDraft();
        app.keyboardOff();
        JSONObject card = visible.optJSONObject("card");
        JSONObject answer;
        if (reveal)
            answer = StudyActivity.obj("reveal", true);
        else if (card.optString("mode").equals("locate"))
            answer = card.optBoolean("trace") ? StudyActivity.obj("paths", strokes) : StudyActivity.obj("point", pins.optJSONArray(0));
        else if (card.optString("mode").equals("countries")) {
            if (tapped.isEmpty()) {
                app.message("Tap the countries or show the answer.");
                return;
            }
            answer = StudyActivity.obj("countries", new JSONArray(tapped));
        } else {
            if (draft.trim().isEmpty()) {
                app.message("Enter a name or show the answer.");
                return;
            }
            answer = StudyActivity.obj("text", draft);
        }
        long now = System.currentTimeMillis();
        long received = preview == null ? visible.optLong("receivedAt", now) : previewShownAt;
        JSONObject request = StudyActivity.obj("token", visible.optString("token"), "answer", answer,
            "elapsedMs", Math.max(0L, now-received), "checkId", UUID.randomUUID().toString());
        if (preview != null) {
            queuedCheck = request;
            if (entry != null) entry.setEnabled(false);
            if (check != null) check.setEnabled(false);
            app.updateMapCheck();
            app.message("Answer queued…");
        } else saveCheck(request);
    }
    private static JSONObject questionGeometry(JSONObject question) {
        JSONObject card = question.optJSONObject("card");
        return card == null ? null : card.optJSONObject("geometry");
    }
    private void prepareNext(String token) {
        if (token.equals(preparedFor)) return;
        preparedFor = token;
        preparedNext = null;
        app.panel.postOnAnimationDelayed(() -> {
            if (app.isDestroyed() || app.restartingAccount || app.isWorking() || !app.showing("study") ||
                !token.equals(session.optString("token"))) return;
            StudyActivity.io.execute(() -> {
                try {
                    JSONObject next = app.db.api("device/next-preview",StudyActivity.obj("token",token,"shuffle",shuffle));
                    app.ui(() -> { if (token.equals(preparedFor) && next.has("card")) preparedNext = next; });
                } catch (Exception e) { android.util.Log.d("bunnygeo","Next card will be selected on rating",e); }
            });
        },50);
    }
    private void saveCheck(JSONObject request) {
        app.work(() -> {
            JSONObject pending = copyFields(session).put("pendingCheck", request).put("pins", pins).put("strokes", strokes);
            app.db.saveStudyProgress(pending);
            app.ui(() -> session = pending);
            completeCheck(pending);
        }, () -> renderStudy(false));
    }
    // Session transitions replace top-level fields. The map geometry is immutable.
    private static JSONObject copyFields(JSONObject source) throws JSONException {
        JSONObject copy = new JSONObject();
        for (var keys = source.keys(); keys.hasNext();) {
            String key = keys.next();
            copy.put(key, source.get(key));
        }
        return copy;
    }
    private void completeCheck(JSONObject pending) throws Exception {
        // Recover an older pending check with its original receipt ID.
        JSONObject request = copyFields(pending.getJSONObject("pendingCheck"));
        request.remove("previewShuffle");
        JSONObject card = pending.getJSONObject("card");
        String mode = card.getString("mode");
        request.put("displayMap",mode.equals("identify") || mode.equals("locate") || mode.equals("outline") || mode.equals("countries"));
        if (!card.isNull("version") && questionGeometry(pending) != null)
            request.put("questionGeometryVersion",card.getInt("version"));
        JSONObject result = app.db.api("device/check", request);
        JSONObject checked = copyFields(pending).put("result",result);
        checked.remove("pendingCheck");
        app.db.saveStudyProgress(checked);
        app.ui(() -> session = checked);
    }
    private void syncAnswer() {
        app.message("Checking…");
        app.work(() -> completeCheck(session), () -> renderStudy(false));
    }
    private void rate(int grade) {
        app.work(() -> {
            JSONObject pending = copyFields(session).put("rating", grade).put("nextShuffle", shuffle);
            app.db.saveStudyProgress(pending);
            app.ui(() -> session = pending);
        }, this::sendRating);
    }
    private void sendRating() {
        if (app.isWorking()) return;
        JSONObject result = session.optJSONObject("result");
        preview = result == null || !app.showing("study") ? null : result.optJSONObject("prepared");
        if (preview == null && app.showing("study") && session.optString("token").equals(preparedFor)) preview = preparedNext;
        if (preview != null) {
            draft = "";
            pins = new JSONArray();
            strokes = new JSONArray();
            previewShownAt = System.currentTimeMillis();
            renderStudy(true);
        }
        app.message("Saving rating…");
        app.work(this::saveRating, () -> {
            boolean matched = preview != null && preview.optString("token").equals(session.optString("token"));
            JSONObject early = queuedCheck;
            preview = queuedCheck = null;
            if (!app.showing("study")) return;
            if (!matched) renderStudy(true);
            else if (early != null) saveCheck(early);
        });
    }
    private void saveRating() throws Exception {
        JSONObject rated = session;
        if (rated.has("pendingCheck")) completeCheck(rated);
        JSONObject saved = app.db.api("study/rate", StudyActivity.obj("token", rated.getString("token"),
            "rating", rated.getInt("rating"), "nextShuffle", rated.optString("nextShuffle", shuffle), "offline", true));
        if (app.db.studiesAccount()) ReviewUploadJob.schedule(app.getApplicationContext());
        JSONObject next = saved.getJSONObject("next"), totals = saved.getJSONObject("stats");
        boolean matched = preview != null && preview.optString("token").equals(next.optString("token"));
        if (next.optJSONObject("card") != null) next.put("receivedAt", matched ? previewShownAt : System.currentTimeMillis());
        app.db.saveAdvance(next, totals);
        app.ui(() -> {
            session = next;
            stats = totals;
            if (!matched) {
                pins = new JSONArray();
                strokes = new JSONArray();
                draft = "";
            }
        });
    }
}
