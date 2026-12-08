package me.mhsb.geo;

import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.Gravity;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The study tab: shows the current question and its answer, checks and rates it, and syncs
 * the saved cards, answers and ratings with the server in the background.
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
    OfflineStudy.Snapshot savedCards = OfflineStudy.Snapshot.empty();
    private JSONObject preview, preparedNext;
    JSONObject queuedCheck;
    private String preparedFor;
    private long previewShownAt;
    JSONArray pins = new JSONArray();
    String draft = "";
    private JSONObject answerShown;
    boolean continueStudy;
    boolean offlineSyncing;

    StudyScreen(StudyActivity app, AtlasView map) {
        this.app = app;
        this.map = map;
    }

    /** Shows the study state read from the phone when the activity starts. */
    void load(boolean dropDraft, JSONObject stored, OfflineStudy.Snapshot saved, JSONObject totals) {
        if (dropDraft) {
            draft = "";
            pins = new JSONArray();
        }
        session = stored;
        savedCards = saved;
        stats = totals;
        JSONObject current = visibleQuestion();
        if (current.has("pins"))
            pins = current.optJSONArray("pins");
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
        session = new JSONObject(); stats = new JSONObject(); savedCards = OfflineStudy.Snapshot.empty();
        preview = queuedCheck = null;
        draft = "";
        pins = new JSONArray();
    }
    JSONObject visibleQuestion() {
        if (savedCards.active().has("card")) return savedCards.active();
        return preview == null ? session : preview;
    }
    private void updateSavedCards(String scope) throws Exception {
        var state = app.db.offline.read(scope,System.currentTimeMillis());
        preloadSavedCards(scope,state);
        app.ui(() -> { if (java.util.Objects.equals(scope,app.db.scope())) savedCards = state; });
    }
    void preloadSavedCards(String scope, OfflineStudy.Snapshot state) {
        StudyActivity.atlasIO.execute(() -> {
            try (PhoneStore reader = new PhoneStore(app.getApplicationContext())) {
                app.db.warmGrading();
                boolean answering = state.active().has("card") && !state.active().has("result");
                if (answering) app.db.preparePin(state.active());
                if (state.available() == 0) return;
                reader.offline.prompts = app.db.offline.prompts;
                JSONObject next = reader.offline.warmNext(scope,System.currentTimeMillis());
                if (!answering && next != null) app.db.preparePin(next);
            } catch (Exception e) { android.util.Log.w("bunnygeo","Could not preload study card",e); }
        });
    }
    private void reportOverlaps(int count) {
        if (count > 0) app.message("Offline reviews synced. A newer schedule was kept for " + count + (count==1 ? " card." : " cards."));
    }
    void syncSavedInBackground() {
        // Keep a slow upload off the executor that persists answers and paints the next card.
        String scope = app.db.scope();
        StudySignIn identity = app.db.signIn;
        offlineSyncing = true;
        ReviewUploadJob.worker.execute(() -> {
            Exception failure = null;
            int conflicts = 0;
            try (PhoneStore uploader = new PhoneStore(app.getApplicationContext())) {
                uploader.signIn = identity;
                uploader.offline.prompts = app.db.offline.prompts;
                conflicts = uploader.uploads.exchange(scope,shuffle,true);
            } catch (Exception e) { failure = e; }
            int overlaps = conflicts;
            Exception error = failure;
            app.ui(() -> StudyActivity.io.execute(() -> {
                try {
                    var pack = app.db.offline.read(scope,System.currentTimeMillis());
                    preloadSavedCards(scope,pack);
                    JSONObject totals = app.db.state("stats");
                    app.ui(() -> {
                        offlineSyncing = false;
                        if (app.signedOut()) { app.resumeDeviceStudy(); return; }
                        if (!scope.equals(app.db.scope())) return;
                        savedCards = pack; stats = totals;
                        if (!app.isWorking() && app.showing("study") && !visibleQuestion().has("card")) {
                            if (continueStudy && pack.available() > 0) startSaved();
                            else {
                                continueStudy = false;
                                renderStudy(false);
                            }
                        }
                        if (error == null) {
                            reportOverlaps(overlaps);
                            app.browseScreen.downloadPlaces(false);
                        } else {
                            if (app.showing("study") && !visibleQuestion().has("card"))
                                app.message("Cloud sync will retry. " + error.getMessage());
                            app.syncTimer.removeCallbacks(app.flushReviews);
                            if (app.started) app.syncTimer.postDelayed(app.flushReviews, 60_000);
                        }
                        app.syncWhenReady();
                    });
                } catch (Exception e) { app.ui(() -> { offlineSyncing = false; app.message(e.getMessage()); }); }
            }));
        });
    }
    void syncStudy() {
        app.message(app.db.onDevice() ? "" : "Syncing…");
        boolean pending = session.has("pendingCheck") || session.has("rating");
        String visibleToken = visibleQuestion().optString("token");
        int[] conflicts = {0};
        String scope = app.db.scope();
        app.work(() -> {
            // Always reload after authorization: newly selected accounts have their own drafts.
            JSONObject stored = app.db.state("session");
            if (stored.has("card") && !session.has("card")) {
                app.ui(() -> {session = stored; app.syncRequested = true;});
                return;
            }
            if (!app.db.onDevice() && scope != null) {
                try {
                    conflicts[0] = app.db.uploads.syncOffline(scope);
                } finally {
                    updateSavedCards(scope);
                }
            }
            if (session.has("rating")) uploadRating();
            else {
                if (session.has("pendingCheck")) uploadAnswer();
                downloadStats();
            }
        }, () -> {
            if (app.showing("study")) {
                boolean changed = !visibleToken.equals(visibleQuestion().optString("token"));
                if (changed || !visibleQuestion().has("card") || pending || app.syncRequested) renderStudy(changed || pending || app.syncRequested);
            } else if (!app.showing("browse")) {
                app.openTab();
            }
            reportOverlaps(conflicts[0]);
            if (!app.db.onDevice()) app.browseScreen.downloadPlaces(false);
        });
    }
    private void refresh() {
        renderStudy(true);
        if (!app.db.onDevice() && !session.has("card")) { app.flushReviews.run(); return; }
        app.message(app.db.onDevice() ? "" : "Syncing…");
        app.work(this::downloadStats, () -> renderStudy(false));
    }
    private void downloadStats() throws Exception {
        JSONObject response = app.db.api("stats", null);
        app.db.save("stats", response);
        app.ui(() -> stats = response);
    }
    private void next() {
        app.keyboardOff();
        if (!app.db.onDevice()) {
            continueStudy = true;
            if (savedCards.available() > 0) startSaved();
            else if (PhoneStore.hosted() && app.connectivity.getActiveNetwork() == null)
                app.message("Connect to download more study cards.");
            else { app.message("Preparing study cards…"); if (!offlineSyncing) app.flushReviews.run(); }
            return;
        }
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
        boolean locating = mode.equals("locate"), identify = mode.equals("identify");
        app.resetPanel(locating || identify);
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
            JSONObject counts = stats.optJSONObject("counts");
            if (counts != null) {
                heading.addView(app.label(stats.optInt("today") + " reviewed today", 13, false));
                LinearLayout counters = app.row();
                app.panel.addView(counters);
                countLabel(counters, counts.optInt("new") + " new", 0xff6084a0);
                countLabel(counters, counts.optInt("learning") + " learning", 0xffb67d45);
                countLabel(counters, counts.optInt("review") + " due", 0xff648a71);
            }
            if (savedCards.available() > 0) {
                app.primary(app.button(app.panel,"Start studying",this::startSaved));
            } else if (counts == null
                || counts.optInt("new") + counts.optInt("learning") + counts.optInt("review") > 0)
                app.primary(app.button(app.panel, "Start studying", this::next));
            else
                app.panel.addView(app.label("All caught up", 19, true));
            if (savedCards.pending() > 0) {
                app.panel.addView(app.label(savedCards.pending() + " offline " + (savedCards.pending()==1 ? "review" : "reviews") + " waiting to sync",14,false));
            }
            if (!app.db.onDevice())
                app.button(app.panel, "Sync", () -> { app.syncRequested = true; app.syncWhenReady(); });
            return;
        }
        boolean trace = card.optBoolean("trace");
        app.setMapVisible(locating || identify);
        JSONObject place = result == null ? card : result.optJSONObject("place");
        JSONObject shape = place.optJSONObject("geometry");
        if (result != null && result.optBoolean("reuseQuestionGeometry"))
            shape = questionGeometry(visible);
        app.geometry(shape, place.optJSONArray("center"),
            result == null || result.optBoolean("selfGrade") || result.optBoolean("correct") ? AtlasView.GREEN : AtlasView.RED);
        JSONArray bounds = card.optJSONArray("mapBounds");
        if (frame && identify && bounds == null) map.fitPlace(card.optJSONArray("center"), IDENTIFY_ZOOM);
        else if (frame) map.frame(card.optJSONArray("center"), bounds);
        map.setPins(pins);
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
            if (visible.has("offlinePlace"))
                app.button(app.panel, "Show saved solution", this::showOfflineSolution);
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
            if (app.db.onDevice() && !result.has("prepared")) prepareNext(visible.optString("token"));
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
        check.setEnabled(locating ? pins.length() >= (trace ? 2 : 1) : !draft.trim().isEmpty());
        if (locating) app.showMapCheck(checkLabel);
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
        } else if (locating) {
            String instruction = trace ? "Tap points along the feature" : "Tap the map to place a pin";
            String placedHint = trace && pins.length() == 1 ? "Tap another point" : "Drag to adjust";
            TextView guidance = app.label(pins.length() == 0 ? instruction : placedHint,15,false);
            answerRow.addView(guidance, 0, app.weight());
            map.onTap = (x, y) -> {
                if ((app.isWorking() && preview == null) || queuedCheck != null) return;
                if (!trace)
                    pins = new JSONArray();
                pins.put(new JSONArray(java.util.Arrays.asList(x, y)));
                map.setPins(pins);
                guidance.setText(trace && pins.length() < 2 ? "Tap another point" : "Drag to adjust");
                check.setEnabled(pins.length() >= (trace ? 2 : 1));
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
    /** A reply's text, or an empty text when the reply leaves it out or sends null. */
    private static String text(JSONObject reply, String key) {
        return reply.isNull(key) ? "" : reply.optString(key);
    }
    private void addQuestionMenu(LinearLayout heading, boolean trace) {
        Button more = app.actionButton(heading, "⋮", anchor -> {
            PopupMenu menu = new PopupMenu(app, anchor);
            menu.getMenu().add("Show answer").setOnMenuItemClickListener(item -> { check(true); return true; });
            if (trace && pins.length() > 0) menu.getMenu().add("Clear trace").setOnMenuItemClickListener(item -> {
                if ((!app.isWorking() || preview != null) && queuedCheck == null) {
                    pins = new JSONArray();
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
    void startSaved() {
        continueStudy = true;
        String scope = app.db.scope();
        if (scope == null) return;
        app.work(() -> {
            app.db.offline.start(scope,System.currentTimeMillis());
            updateSavedCards(scope);
        }, () -> {
            draft = ""; pins = new JSONArray();
            renderStudy(true);
            if (!savedCards.active().has("card")) app.message("The saved cards have expired. Download a fresh set.");
        });
    }
    private void end() {
        continueStudy = false;
        if (!app.db.onDevice()) app.syncRequested = true;
        if (savedCards.active().has("card")) {
            String scope = app.db.scope();
            app.work(() -> {
                app.db.offline.pause(scope,savedCards.active());
                updateSavedCards(scope);
            }, () -> {pins=new JSONArray(); draft=""; renderStudy(true);});
            return;
        }
        app.work(() -> app.db.clearSession(), () -> {
            session = new JSONObject();
            pins = new JSONArray();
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
            answer = card.optBoolean("trace") ? StudyActivity.obj("path", pins) : StudyActivity.obj("point", pins.optJSONArray(0));
        else {
            if (draft.trim().isEmpty()) {
                app.message("Enter a name or show the answer.");
                return;
            }
            answer = StudyActivity.obj("text", draft);
        }
        long now = System.currentTimeMillis();
        long received = preview == null ? visible.optLong("receivedAt", now) : previewShownAt;
        JSONObject request = StudyActivity.obj("token", visible.optString("token"), "answer", answer,
            "elapsedMs", Math.max(0L, now-received), "checkId", UUID.randomUUID().toString(),
            "previewShuffle", app.db.onDevice() ? null : shuffle);
        if (preview != null) {
            queuedCheck = request;
            if (entry != null) entry.setEnabled(false);
            if (check != null) check.setEnabled(false);
            app.updateMapCheck();
            app.message("Answer queued…");
        } else if (savedCards.active().has("card")) {
            String scope = app.db.scope();
            app.work(() -> {
                app.db.offline.check(scope,visible,request,pins);
                updateSavedCards(scope);
            }, () -> renderStudy(false));
        } else saveCheck(request);
    }
    private static JSONObject questionGeometry(JSONObject question) {
        JSONObject card = question.optJSONObject("card");
        JSONObject shape = card == null ? null : card.optJSONObject("geometry");
        JSONObject solution = question.optJSONObject("offlinePlace");
        return shape != null || solution == null ? shape : solution.optJSONObject("geometry");
    }
    private void prepareNext(String token) {
        if (token.equals(preparedFor)) return;
        preparedFor = token;
        preparedNext = null;
        app.panel.postOnAnimationDelayed(() -> {
            if (app.isDestroyed() || app.restartingAccount || app.isWorking() || !app.showing("study") ||
                !token.equals(session.optString("token")) || !app.db.onDevice()) return;
            StudyActivity.io.execute(() -> {
                try {
                    JSONObject next = app.db.api("device/next-preview",StudyActivity.obj("token",token,"shuffle",shuffle));
                    app.ui(() -> { if (token.equals(preparedFor) && next.has("card")) preparedNext = next; });
                } catch (Exception e) { android.util.Log.d("bunnygeo","Next card will be selected on rating",e); }
            });
        },50);
    }
    private void saveCheck(JSONObject request) {
        boolean local = app.db.onDevice();
        app.work(() -> {
            JSONObject pending = copyFields(session).put("pendingCheck", request).put("pins", pins);
            app.db.saveStudyProgress(pending);
            app.ui(() -> session = pending);
            if (local) completeCheck(pending);
        }, () -> { if (local) renderStudy(false); else syncAnswer(); });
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
    private void showOfflineSolution() {
        app.work(() -> {
            JSONObject answer = session.getJSONObject("pendingCheck").getJSONObject("answer");
            String feedback = answer.has("text") ? "Your answer was " + answer.getString("text") + ". " : "";
            JSONObject result = StudyActivity.obj("selfGrade", true, "place", session.getJSONObject("offlinePlace"),
                "message", feedback + "Rate your recall. Your answer will be checked when you sync.");
            JSONObject revealed = copyFields(session).put("result", result);
            app.db.save("session", revealed);
            app.ui(() -> session = revealed);
        }, () -> renderStudy(false));
    }
    private void uploadAnswer() throws Exception {
        completeCheck(session);
    }
    private void completeCheck(JSONObject pending) throws Exception {
        JSONObject request = pending.getJSONObject("pendingCheck");
        boolean local = app.db.onDevice();
        if (local) {
            // Recover an older pending check with its original receipt ID.
            request = copyFields(request);
            request.remove("previewShuffle");
            JSONObject card = pending.getJSONObject("card");
            String mode = card.getString("mode");
            request.put("displayMap",mode.equals("identify") || mode.equals("locate") || mode.equals("outline"));
            if (!card.isNull("version") && questionGeometry(pending) != null)
                request.put("questionGeometryVersion",card.getInt("version"));
        }
        JSONObject result = app.db.api(local ? "device/check" : "study/check", request);
        JSONObject checked = copyFields(pending).put("result",result);
        checked.remove("pendingCheck");
        app.db.saveStudyProgress(checked);
        app.ui(() -> session = checked);
    }
    private void syncAnswer() {
        app.message("Checking…");
        app.work(this::uploadAnswer, () -> renderStudy(false));
    }
    private void rate(int grade) {
        if (savedCards.active().has("card")) {
            String scope = app.db.scope();
            app.work(() -> {
                app.db.offline.rate(scope,savedCards.active(),grade,System.currentTimeMillis());
                ReviewUploadJob.schedule(app.getApplicationContext());
                updateSavedCards(scope);
            }, () -> {
                pins = new JSONArray(); draft = "";
                renderStudy(true);
                continueStudy = true;
                if (savedCards.pending() >= 4 || !savedCards.active().has("card") ||
                    (savedCards.available() <= 2 && savedCards.pending() >= 2)) {
                    app.syncTimer.removeCallbacks(app.flushReviews);
                    app.syncRequested = true;
                } else if (savedCards.pending() == 1) {
                    app.syncTimer.removeCallbacks(app.flushReviews);
                    app.syncTimer.postDelayed(app.flushReviews,30_000);
                }
            });
            return;
        }
        app.work(() -> {
            JSONObject pending = copyFields(session).put("rating", grade).put("nextShuffle", shuffle);
            app.db.saveStudyProgress(pending);
            app.ui(() -> session = pending);
        }, this::sendRating);
    }
    private void sendRating() {
        if (app.isWorking()) return;
        JSONObject result = session.optJSONObject("result");
        preview = !app.db.onDevice() || result == null || !app.showing("study") ? null : result.optJSONObject("prepared");
        if (preview == null && app.db.onDevice() && app.showing("study") && session.optString("token").equals(preparedFor)) preview = preparedNext;
        if (preview != null) {
            draft = "";
            pins = new JSONArray();
            previewShownAt = System.currentTimeMillis();
            renderStudy(true);
        }
        app.message(app.db.onDevice() ? "Saving rating…" : "Syncing rating…");
        app.work(this::uploadRating, () -> {
            boolean matched = preview != null && preview.optString("token").equals(session.optString("token"));
            JSONObject early = queuedCheck;
            preview = queuedCheck = null;
            if (!app.showing("study")) return;
            if (!matched) renderStudy(true);
            else if (early != null) saveCheck(early);
        });
    }
    private void uploadRating() throws Exception {
        JSONObject rated = session;
        if (rated.has("pendingCheck")) uploadAnswer();
        // An upgraded phone may still have one old server-issued question. Finish it once,
        // then switch to buffered study. A lost response can retry the same legacy token.
        if (!app.db.onDevice()) {
            app.db.api("study/rate",StudyActivity.obj("token",rated.getString("token"),"rating",rated.getInt("rating")));
            app.db.clearSession();
            app.ui(() -> {
                session = new JSONObject(); pins = new JSONArray(); draft = "";
                continueStudy = app.showing("study"); app.syncRequested = true;
            });
            return;
        }
        JSONObject saved = app.db.api("study/rate", StudyActivity.obj("token", rated.getString("token"),
            "rating", rated.getInt("rating"), "nextShuffle", rated.optString("nextShuffle", shuffle), "offline", true));
        JSONObject next = saved.getJSONObject("next"), totals = saved.getJSONObject("stats");
        boolean matched = preview != null && preview.optString("token").equals(next.optString("token"));
        if (next.optJSONObject("card") != null) next.put("receivedAt", matched ? previewShownAt : System.currentTimeMillis());
        app.db.saveAdvance(next, totals);
        app.ui(() -> {
            session = next;
            stats = totals;
            if (!matched) {
                pins = new JSONArray();
                draft = "";
            }
        });
    }
}
