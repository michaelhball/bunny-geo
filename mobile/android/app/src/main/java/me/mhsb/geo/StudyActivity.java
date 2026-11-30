package me.mhsb.geo;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.res.ColorStateList;
import java.util.Locale;
import java.util.TreeSet;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class StudyActivity extends Activity {
    private static final int INK = 0xff243b30, MUTED = 0xff57695e;
    private static final ExecutorService io = Executors.newSingleThreadExecutor();
    private final String shuffle = UUID.randomUUID().toString();
    private PhoneStore db;
    private LinearLayout page, tabs;
    LinearLayout panel;
    private SettingsScreen settingsScreen;
    private StatsScreen statsScreen;
    private ContinentScreen games;
    private AtlasView map;
    private TextView notice;
    private EditText entry;
    private Button check, account;
    private JSONObject session = new JSONObject(), stats = new JSONObject();
    private JSONArray pins = new JSONArray();
    private String tab = "study", draft = "", query = "", browseKind = "", selectedPlace = "";
    private List<PhoneStore.PlaceName> placeNames;
    private ArrayAdapter<PhoneStore.PlaceName> placeResults;
    private JSONObject browsePlace;
    private boolean relief;
    private boolean busy, ready, started, syncRequested, signingIn, downloadingPlaces;
    private static final ExecutorService atlasIO = Executors.newSingleThreadExecutor();
    private static final ExecutorService catalogIO = Executors.newSingleThreadExecutor();
    private ScrollView scroll;
    // Short prompts give the map the rest of the screen. Long prompts can scroll.
    private final class StudyPanel extends ScrollView {
        StudyPanel() {
            super(StudyActivity.this);
        }
        @Override
        protected void onMeasure(int width, int height) {
            if (map != null && map.getVisibility() == View.GONE) {
                super.onMeasure(width, height);
                return;
            }
            int cap = Math.max(dp(112), (page.getHeight() - tabs.getHeight()) / 2);
            super.onMeasure(width, MeasureSpec.makeMeasureSpec(cap, MeasureSpec.AT_MOST));
        }
    }

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        db = new PhoneStore(getApplicationContext());
        if (saved != null) {
            draft = saved.getString("draft", "");
            tab = saved.getString("tab", "study");
            query = saved.getString("query", "");
            try {
                pins = new JSONArray(saved.getString("pins", "[]"));
            } catch (JSONException ignored) {
            }
        }
        page = column();
        page.setBackgroundColor(Color.WHITE);
        setContentView(page);
        page.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        LinearLayout header = row();
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(16), 0, dp(8), 0);
        header.addView(label("bunny geo", 20, true), weight());
        if (PhoneStore.hosted()) account = button(header, "Sign in", this::signIn);
        page.addView(header);
        tabs = row();
        page.addView(tabs);
        for (String dest : new String[]{"study", "browse", "games", "stats", "settings"}) {
            Button nav = button(tabs, dest, () -> switchTo(dest));
            nav.setPadding(0, 0, 0, 0);
            nav.setLayoutParams(weight());
        }
        settingsScreen = new SettingsScreen(this);
        statsScreen = new StatsScreen(this);
        map = new AtlasView(this);
        games = new ContinentScreen(this,map);
        page.addView(map, new LinearLayout.LayoutParams(-1, 0, 1.25f));
        scroll = new StudyPanel();
        scroll.setFillViewport(false);
        page.addView(scroll, new LinearLayout.LayoutParams(-1, -2));
        page.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            if (b - t != ob - ot)
                scroll.post(scroll::requestLayout);
        });
        panel = column();
        panel.setPadding(dp(16), dp(10), dp(16), dp(12));
        scroll.addView(panel);
        notice = label("", 14, false);
        notice.setPadding(dp(16), dp(4), dp(16), dp(4));
        page.addView(notice);
        message("Loading map…");
        atlasIO.execute(() -> {
            try {
                List<AtlasView.Shape> atlas = AtlasView.load(getApplicationContext());
                ui(() -> map.setAtlas(atlas));
            } catch (java.io.IOException e) {
                ui(() -> message("Could not load the world map."));
            }
        });
        work(
            ()
                -> {
                if (PhoneStore.hosted()) db.googleIdToken = db.credentials.restore();
                JSONObject stored = db.state("session"), totals = db.state("stats");
                ui(() -> {
                    session = stored;
                    stats = totals;
                    if (stored.has("pins"))
                        pins = stored.optJSONArray("pins");
                });
            },
            () -> {
                ready = true;
                updateAccount();
                if (tab.equals("study")) renderStudy(true);
                else if (tab.equals("browse")) openTab();
                else retry(tab, this::openTab);
                syncWhenReady();
            });
    }
    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        if (!signingIn) syncRequested = true;
        syncWhenReady();
    }
    @Override
    protected void onStop() {
        started = false;
        super.onStop();
    }
    private void syncWhenReady() {
        if (!ready || !started || busy || !syncRequested) return;
        syncRequested = false;
        if (PhoneStore.hosted() && !db.hasFreshCredential()) {
            signIn(true);
            return;
        }
        syncStudy();
    }
    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        rememberDraft();
        state.putString("draft", draft);
        state.putString("tab", tab);
        state.putString("pins", pins.toString());
        state.putString("query", query);
    }
    @Override
    protected void onActivityResult(int request, int result, android.content.Intent data) {
        super.onActivityResult(request,result,data);
        if (request == StatsScreen.EXPORT && result == RESULT_OK && data != null)
            statsScreen.export(data.getData());
    }
    @Override
    protected void onDestroy() {
        super.onDestroy();
        map.release();
        io.execute(() -> db.close());
    }
    int dp(float n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }
    private LinearLayout column() {
        LinearLayout x = new LinearLayout(this);
        x.setOrientation(LinearLayout.VERTICAL);
        return x;
    }
    LinearLayout row() {
        LinearLayout x = new LinearLayout(this);
        x.setOrientation(LinearLayout.HORIZONTAL);
        return x;
    }
    private LinearLayout.LayoutParams weight() {
        return new LinearLayout.LayoutParams(0, -2, 1);
    }
    TextView label(String text, int size, boolean bold) {
        TextView v = new TextView(this);
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(bold ? INK : MUTED);
        if (bold)
            v.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return v;
    }
    Button button(LinearLayout parent, String name, Runnable click) {
        Button v = new Button(this, null, android.R.attr.borderlessButtonStyle);
        v.setText(name);
        v.setAllCaps(false);
        v.setMinWidth(0);
        v.setMinimumWidth(0);
        v.setTextColor(INK);
        v.setTextSize(15);
        v.setOnClickListener(w -> {
            if (!busy)
                click.run();
        });
        parent.addView(v);
        return v;
    }
    private void primary(Button b) {
        b.setBackgroundTintList(ColorStateList.valueOf(0xff37634c));
        b.setBackgroundColor(0xff37634c);
        b.setTextColor(Color.WHITE);
    }
    void message(String t) {
        notice.setText(t);
        notice.setVisibility(t.isEmpty() ? View.GONE : View.VISIBLE);
    }
    private void ui(Runnable r) {
        runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed())
                r.run();
        });
    }
    interface Job {
        void run() throws Exception;
    }
    void work(Job task, Runnable done) {
        if (busy)
            return;
        busy = true;
        io.execute(() -> {
            try {
                task.run();
                ui(() -> {
                    busy = false;
                    message("");
                    done.run();
                    syncWhenReady();
                });
            } catch (Exception e) {
                ui(() -> {
                    busy = false;
                    updateAccount();
                    if (tab.equals("study")) {
                        rememberDraft();
                        renderStudy(false);
                    }
                    message(e instanceof java.net.ConnectException
                                || e instanceof java.net.SocketTimeoutException
                            ? (PhoneStore.hosted() ? "Offline · reconnect to sync" : "Offline · reconnect USB to sync")
                            : String.valueOf(e.getMessage()));
                    syncWhenReady();
                });
            }
        });
    }
    static JSONObject obj(Object... values) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < values.length; i += 2) o.put((String) values[i], values[i + 1]);
        } catch (JSONException e) {
            throw new IllegalArgumentException(e);
        }
        return o;
    }
    private void rememberDraft() {
        if (entry != null)
            draft = entry.getText().toString();
    }
    boolean isWorking() { return busy; }
    void keyboardOff() {
        View v = getCurrentFocus();
        if (v != null)
            ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE))
                .hideSoftInputFromWindow(v.getWindowToken(), 0);
    }
    private void switchTo(String dest) {
        if (tab.equals(dest) && (dest.equals("study") || dest.equals("browse"))) return;
        rememberDraft();
        keyboardOff();
        tab = dest;
        message("");
        openTab();
    }
    private void openTab() {
        resetPanel();
        map.setVisibility((tab.equals("settings") || tab.equals("stats")) ? View.GONE : View.VISIBLE);
        map.clearGame();
        map.setRelief(tab.equals("browse") && relief);
        geometry(null,null,AtlasView.GREEN);
        map.setPins(new JSONArray());
        if (tab.equals("games")) games.open();
        else if (tab.equals("settings")) settingsScreen.open();
        else if (tab.equals("stats")) statsScreen.open();
        else if (tab.equals("browse"))
            browse();
        else if (session.has("card"))
            renderStudy(true);
        else
            refresh();
    }
    void resetPanel() {
        panel.removeAllViews();
        entry = null;
        check = null;
        map.onTap = null;
        scroll.scrollTo(0, 0);
        for (int i = 0; i < tabs.getChildCount(); i++) {
            Button b = (Button) tabs.getChildAt(i);
            b.setTypeface(Typeface.DEFAULT, b.getText().equals(tab) ? Typeface.BOLD : Typeface.NORMAL);
            b.setSelected(b.getText().equals(tab));
        }
    }
    private void geometry(JSONObject g, JSONArray center, int tone) {
        try {
            map.highlight(g, center, tone);
        } catch (JSONException e) {
            message("Could not draw this shape.");
        }
    }
    private void updateAccount() {
        if (account == null) return;
        boolean signedIn = db.hasFreshCredential();
        account.setText(signedIn ? "Signed in" : "Sign in");
        account.setEnabled(!signedIn);
    }
    private void signIn() {
        signIn(false);
    }
    private void signIn(boolean returningAccount) {
        if (BuildConfig.WEB_CLIENT_ID.isEmpty()) {
            message("This build still needs its Google sign-in client ID.");
            return;
        }
        busy = signingIn = true;
        GoogleSignIn.start(this, io, returningAccount, token -> {
            db.credentials.save(token);
            ui(() -> {
                busy = signingIn = false;
                db.googleIdToken = token;
                updateAccount();
                syncRequested = true;
                syncWhenReady();
            });
        }, error -> ui(() -> {
            busy = signingIn = false;
            updateAccount();
            message(returningAccount ? "Sign in to sync with the private server." : error);
        }));
    }
    private void syncStudy() {
        message("Syncing…");
        boolean pending = session.has("pendingCheck") || session.has("rating");
        work(() -> {
            if (session.has("rating")) uploadRating();
            else if (session.has("pendingCheck")) uploadAnswer();
            downloadStats();
        }, () -> {
            if (tab.equals("study")) {
                if (pending || !session.has("card")) renderStudy(false);
            } else if (!tab.equals("browse")) {
                openTab();
            }
            downloadPlaces(false);
        });
    }
    void request(String route, String method, JSONObject body, java.util.function.Consumer<JSONObject> done) {
        JSONObject[] response = new JSONObject[1];
        work(() -> response[0] = db.request(route, method, body), () -> done.accept(response[0]));
    }

    void retry(String title, Runnable reload) {
        resetPanel();
        panel.addView(label(title, 22, true));
        button(panel, "Reload", reload);
    }

    private void refresh() {
        renderStudy(true);
        message("Syncing…");
        work(this::downloadStats, () -> renderStudy(false));
    }
    private void downloadStats() throws Exception {
        JSONObject response = db.api("stats", null);
        db.save("stats", response);
        ui(() -> stats = response);
    }
    private void next() {
        keyboardOff();
        message("Loading card…");
        work(
            ()
                -> {
                JSONObject q = db.api("study/next", obj("shuffle", shuffle, "offline", true));
                if (q.optJSONObject("card") == null) {
                    db.clearSession();
                    q = new JSONObject();
                } else
                    db.save("session", q.put("receivedAt", System.currentTimeMillis()));
                JSONObject loaded = q;
                ui(() -> {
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
    private void renderStudy(boolean frame) {
        resetPanel();
        JSONObject card = session.optJSONObject("card"), result = session.optJSONObject("result");
        if (card == null) {
            map.setVisibility(View.VISIBLE);
            geometry(null, null, AtlasView.GREEN);
            map.setPins(new JSONArray());
            if (frame)
                map.frame(null, null);
            panel.addView(label("study", 23, true));
            JSONObject counts = stats.optJSONObject("counts");
            if (counts != null)
                panel.addView(label(stats.optInt("today") + " reviewed today · " + counts.optInt("new")
                        + " new · " + counts.optInt("learning") + " learning · "
                        + counts.optInt("review") + " due",
                    15, false));
            if (counts == null
                || counts.optInt("new") + counts.optInt("learning") + counts.optInt("review") > 0)
                primary(button(panel, "Start studying", this::next));
            else
                panel.addView(label("All caught up", 19, true));
            button(panel, "Study deck", () -> settingsScreen.pickDeck(this::refresh));
            button(panel, "Sync", () -> { syncRequested = true; syncWhenReady(); });
            return;
        }
        String mode = card.optString("mode");
        boolean locating = mode.equals("locate"), identify = mode.equals("identify");
        boolean trace = card.optBoolean("trace");
        map.setVisibility(locating || identify ? View.VISIBLE : View.GONE);
        JSONObject place = result == null ? card : result.optJSONObject("place");
        geometry(place.optJSONObject("geometry"), place.optJSONArray("center"),
            result == null || result.optBoolean("selfGrade") || result.optBoolean("correct") ? AtlasView.GREEN : AtlasView.RED);
        if (frame)
            map.frame(card.optJSONArray("center"), card.optJSONArray("mapBounds"));
        map.setPins(pins);
        if (session.has("rating")) {
            panel.addView(label("Rating saved on this phone", 20, true));
            button(panel, "Sync rating", this::sendRating);
            button(panel, "Discard unsynced rating",
                ()
                    -> new AlertDialog.Builder(this)
                        .setMessage("Discard this rating from this phone?")
                        .setNegativeButton("Keep rating", null)
                        .setPositiveButton("Discard", (dialog, which) -> end())
                        .show());
            return;
        }
        if (session.has("pendingCheck") && result == null) {
            panel.addView(label("Answer saved on this phone", 20, true));
            button(panel, "Sync answer", this::syncAnswer);
            if (session.has("offlinePlace"))
                button(panel, "Show saved solution", this::showOfflineSolution);
            button(panel, "End session", () -> new AlertDialog.Builder(this)
                .setMessage("Discard this unsynced answer?").setNegativeButton("Keep answer", null)
                .setPositiveButton("Discard", (d,w) -> end()).show());
            return;
        }
        if (result != null) {
            JSONObject facts = result.optJSONObject("facts"), population = result.optJSONObject("population");
            String answerName = population != null ? "About " + population.optString("label") + " people"
                : mode.equals("capital") && facts != null ? facts.optString("capital") : place.optString("name");
            panel.addView(label(answerName, 23, true));
            if (mode.equals("outline")) panel.addView(DeckVisuals.outline(this,card.optJSONObject("geometry")), -1, dp(200));
            if (facts != null && (mode.equals("flag") || mode.equals("fromFlag")))
                panel.addView(DeckVisuals.flag(this,facts.optString("flag"),"Correct flag"),-1,dp(120));
            if (mode.equals("define") || mode.equals("term")) panel.addView(label(place.optString("info"),16,false));
            if (population != null) panel.addView(label(population.optString("cue"),16,false));
            panel.addView(label(result.optString("message"), 16, false));
            JSONObject fact = result.optJSONObject("placeFact");
            if (fact != null)
                panel.addView(label(fact.optString("text"), 16, false));
            LinearLayout ratings = row();
            panel.addView(ratings);
            String[] names = {"Again", "Hard", "Good", "Easy"};
            JSONArray intervals = result.optJSONArray("intervals");
            for (int i = 0; i < 4; i++) {
                int grade = i + 1;
                JSONObject interval = intervals == null ? null : intervals.optJSONObject(i);
                Button b =
                    button(ratings, interval == null ? names[i] : names[i] + "\n" + formatInterval(interval), () -> rate(grade));
                b.setPadding(0, 0, 0, 0);
                b.setTextSize(14);
                b.setLayoutParams(weight());
            }
            return;
        }
        String prompt = "Name the highlighted place";
        switch (mode) {
            case "locate": prompt = card.optString("name"); break;
            case "outline":
                panel.addView(DeckVisuals.outline(this,card.optJSONObject("geometry")),-1,dp(260));
                prompt = "Which country is this?"; break;
            case "capital": prompt = "What is the capital of " + card.optString("name") + "?"; break;
            case "fromCapital": prompt = "Which place has " + card.optString("capital") + " as its capital?"; break;
            case "fromFlag":
                panel.addView(DeckVisuals.flag(this,card.optString("flag"),"Flag to identify"),-1,dp(180));
                prompt = "Which place uses this flag?"; break;
            case "flag": prompt = "Choose the flag of " + card.optString("name"); break;
            case "term": prompt = card.optString("definition"); break;
            case "define": prompt = "Which definition fits " + card.optString("name") + "?"; break;
            case "population": prompt = "About how many people lived in " + card.optString("name") +
                ", " + card.optString("country") + "?"; break;
        }
        panel.addView(label(prompt, 22, true));
        if (mode.equals("population"))
            panel.addView(label(card.optString("area") + " · " + card.optInt("year") + " · Within 25% counts",16,false));
        if (!card.optString("hint").isEmpty()) panel.addView(label(card.optString("hint"),16,false));
        boolean choice = mode.equals("flag") || mode.equals("define");
        if (choice) {
            JSONArray options = card.optJSONArray(mode.equals("flag") ? "choices" : "definitions");
            RadioGroup group = new RadioGroup(this);
            panel.addView(group);
            for (int i=0;i<options.length();i++) {
                RadioButton option = new RadioButton(this);
                String value;
                if (mode.equals("flag")) {
                    JSONObject flag = options.optJSONObject(i);
                    value = flag.optString("id");
                    ImageView image = DeckVisuals.flag(this,flag.optString("flag"),"Flag " + (i+1));
                    group.addView(image,-1,dp(64));
                    image.setOnClickListener(v->option.setChecked(true));
                    option.setText("Flag " + (i+1));
                } else {
                    value = options.optString(i);
                    option.setText(value);
                }
                group.addView(option);
                option.setChecked(value.equals(draft));
                option.setOnCheckedChangeListener((b,on)->{ if (on) draft=value; });
            }
        } else if (locating) {
            panel.addView(label(
                trace ? "Tap points along the feature." : "Tap the map to place your pin.", 15, false));
            map.onTap = (x, y) -> {
                if (busy)
                    return;
                if (!trace)
                    pins = new JSONArray();
                pins.put(new JSONArray(java.util.Arrays.asList(x, y)));
                map.setPins(pins);
                check.setEnabled(pins.length() >= (trace ? 2 : 1));
            };
            if (trace)
                button(panel, "Clear trace", () -> {
                    pins = new JSONArray();
                    map.setPins(pins);
                    check.setEnabled(false);
                });
        } else {
            entry = new EditText(this);
            entry.setSingleLine(true);
            entry.setHint(mode.equals("population") ? "Population, e.g. 250k" : mode.equals("term") ? "Word" : mode.equals("capital") ? "Capital" : "Place name");
            entry.setText(draft);
            entry.setImeOptions(EditorInfo.IME_ACTION_DONE);
            panel.addView(entry);
            entry.setOnEditorActionListener((v, action, e) -> {
                if (!busy)
                    check(entry.getText().toString().trim().isEmpty());
                return true;
            });
        }
        check = button(panel, "Check answer", () -> check(false));
        primary(check);
        if (locating)
            check.setEnabled(pins.length() >= (trace ? 2 : 1));
        button(panel, "Show answer", () -> check(true));
        button(panel, "End session", this::end);
    }
    private String formatInterval(JSONObject i) {
        if (!i.isNull("days"))
            return i.optInt("days") + " d";
        int seconds = i.optInt("seconds");
        return seconds < 60 ? seconds + " s" : Math.round(seconds / 60f) + " min";
    }
    private void end() {
        work(() -> db.clearSession(), () -> {
            session = new JSONObject();
            pins = new JSONArray();
            draft = "";
            refresh();
        });
    }
    private void check(boolean reveal) {
        rememberDraft();
        keyboardOff();
        JSONObject card = session.optJSONObject("card");
        JSONObject answer;
        if (reveal)
            answer = obj("reveal", true);
        else if (card.optString("mode").equals("locate"))
            answer = card.optBoolean("trace") ? obj("path", pins) : obj("point", pins.optJSONArray(0));
        else {
            if (draft.trim().isEmpty()) {
                message("Enter a name or show the answer.");
                return;
            }
            answer = obj("text", draft);
        }
        long elapsed = Math.max(0L, System.currentTimeMillis() - session.optLong("receivedAt", System.currentTimeMillis()));
        work(() -> {
            JSONObject request = obj("token", session.getString("token"), "answer", answer,
                "checkId", UUID.randomUUID().toString());
            if (session.has("receivedAt")) request.put("elapsedMs", elapsed);
            JSONObject pending = new JSONObject(session.toString()).put("pendingCheck", request).put("pins", pins);
            db.save("session", pending);
            ui(() -> session = pending);
        }, this::syncAnswer);
    }
    private void showOfflineSolution() {
        work(() -> {
            JSONObject answer = session.getJSONObject("pendingCheck").getJSONObject("answer");
            String feedback = answer.has("text") ? "Your answer was " + answer.getString("text") + ". " : "";
            JSONObject result = obj("selfGrade", true, "place", session.getJSONObject("offlinePlace"),
                "message", feedback + "Rate your recall. Your answer will be checked when you sync.");
            JSONObject revealed = new JSONObject(session.toString()).put("result", result);
            db.save("session", revealed);
            ui(() -> session = revealed);
        }, () -> renderStudy(false));
    }
    private void uploadAnswer() throws Exception {
        JSONObject result = db.api("study/check", session.getJSONObject("pendingCheck"));
        JSONObject checked = new JSONObject(session.toString()).put("result", result);
        checked.remove("pendingCheck");
        db.save("session", checked);
        ui(() -> session = checked);
    }
    private void syncAnswer() {
        message("Checking…");
        work(this::uploadAnswer, () -> renderStudy(false));
    }
    private void rate(int grade) {
        work(() -> {
            JSONObject pending = new JSONObject(session.toString()).put("rating", grade);
            db.save("session", pending);
            ui(() -> session = pending);
        }, this::sendRating);
    }
    private void sendRating() {
        renderStudy(false);
        message("Syncing rating…");
        work(this::uploadRating, this::next);
    }
    private void uploadRating() throws Exception {
        if (session.has("pendingCheck")) uploadAnswer();
        db.api("study/rate", obj("token", session.getString("token"), "rating", session.getInt("rating")));
        db.clearSession();
        ui(() -> {
            session = new JSONObject();
            pins = new JSONArray();
            draft = "";
        });
    }
    private void downloadPlaces(boolean force) {
        if (downloadingPlaces) return;
        downloadingPlaces = true;
        String token = db.googleIdToken;
        String day = stats.optString("studyDay");
        int count = stats.optInt("places", -1);
        catalogIO.execute(() -> {
            try (PhoneStore store = new PhoneStore(getApplicationContext())) {
                store.googleIdToken = token;
                JSONObject previous = store.state("catalogSync");
                if (!force && day.equals(previous.optString("day")) && count == previous.optInt("places", -2)) return;
                store.syncPlaces();
                store.save("catalogSync", obj("day", day, "places", count));
                ui(() -> {
                    placeNames = null;
                    if (tab.equals("browse")) {
                        loadPlaceNames();
                        message("Places saved on this phone");
                    }
                });
            } catch (Exception e) {
                ui(() -> { if (tab.equals("browse")) message("Could not download places. Tap Sync places to retry."); });
            } finally {
                ui(() -> downloadingPlaces = false);
            }
        });
    }
    private void regionalTerrain() {
        double[] view=map.viewport();
        if(view[2]>150) {message("Select a place or zoom in to see regional terrain.");return;}
        RegionalTerrain[] model=new RegionalTerrain[1];
        work(()->model[0]=RegionalTerrain.load(getAssets(),view[0],view[1],view[2]),()->model[0].show(this));
    }
    private void placeDetails(String id) {
        if(id.isEmpty()) return;
        String placeId=android.net.Uri.encode(id);
        request("places/"+placeId,"GET",null,place->request("cards?placeId="+placeId,"GET",null,response->{
            JSONArray cards=response.optJSONArray("items");
            LinearLayout content=column();
            content.setPadding(dp(16),dp(8),dp(16),0);
            String info=android.text.Html.fromHtml(place.optString("info"),android.text.Html.FROM_HTML_MODE_LEGACY).toString();
            content.addView(label(place.optString("region")+" · "+place.optString("kind"),15,false));
            if(!info.isEmpty()) content.addView(label(info,16,false));
            JSONArray aliases=place.optJSONArray("aliases");
            if(aliases!=null && aliases.length()>0) {
                List<String> names=new ArrayList<>();
                for(int i=0;i<aliases.length();i++) names.add(aliases.optString(i));
                content.addView(label("Also accepts "+android.text.TextUtils.join(", ",names),15,false));
            }
            ScrollView holder=new ScrollView(this);holder.addView(content);
            AlertDialog dialog=new AlertDialog.Builder(this).setTitle(place.optString("name"))
                .setView(holder).setNegativeButton("Close",null).create();
            String[] states={"New","Learning","Review","Relearning"};
            for(int i=0;i<cards.length();i++) {
                JSONObject c=cards.optJSONObject(i);
                boolean paused=c.optBoolean("suspended");
                String state=states[Math.max(0,Math.min(3,c.optInt("state")))];
                content.addView(label(c.optString("mode")+" · "+(paused?"Paused":state),16,true));
                if(!c.isNull("dueDay")) content.addView(label(c.optString("dueDay"),14,false));
                button(content,paused?"Resume card":"Pause card",()->{
                    dialog.dismiss();
                    request("cards/"+android.net.Uri.encode(c.optString("id")),"PATCH",obj("suspended",!paused),r->placeDetails(id));
                });
            }
            content.addView(label(place.optString("source"),14,false));dialog.show();
        }));
    }

    private void browse() {
        resetPanel();
        map.setPins(new JSONArray());
        geometry(null, null, AtlasView.GREEN);
        if (browsePlace == null) map.frame(null, null);
        else {
            geometry(browsePlace.optJSONObject("geometry"), browsePlace.optJSONArray("center"), AtlasView.GREEN);
            map.fitPlace(browsePlace.optJSONArray("center"));
        }
        LinearLayout tools = row();
        panel.addView(tools);
        EditText search = new EditText(this);
        search.setHint("Search places");
        search.setSingleLine(true);
        search.setText(query);
        tools.addView(search, weight());
        button(tools, "Sync places", () -> {
            keyboardOff();
            message("Downloading places…");
            downloadPlaces(true);
        });
        LinearLayout filters=row();
        panel.addView(filters);
        button(filters,browseKind.isEmpty()?"All types":browseKind,()->{
            TreeSet<String> types = new TreeSet<>();
            if (placeNames != null) for (var place : placeNames) types.add(place.kind());
            List<String> kinds = new ArrayList<>(types);
            kinds.add(0, "All types");
            new AlertDialog.Builder(this).setTitle("Place type").setItems(kinds.toArray(new String[0]),(dialog,i)->{
                browseKind=i==0?"":kinds.get(i); selectedPlace=""; browsePlace=null; browse();
            }).show();
        });
        Button terrain=button(filters,"Terrain",()->{});
        Button surface=button(filters,"3D terrain",this::regionalTerrain);
        surface.setVisibility(relief?View.VISIBLE:View.GONE);
        terrain.setText(relief?"Hide terrain":"Terrain");
        terrain.setOnClickListener(v->{ if(!busy) {
            relief=!relief; map.setRelief(relief); terrain.setText(relief?"Hide terrain":"Terrain");
            surface.setVisibility(relief?View.VISIBLE:View.GONE);
        }});
        Button details=button(panel,"Details and cards",()->placeDetails(selectedPlace));
        details.setVisibility(selectedPlace.isEmpty()?View.GONE:View.VISIBLE);
        ListView list = new ListView(this);
        // ScrollView owns the study panel; the browse list gets its own scroll viewport.
        int available = (page.getHeight() - tabs.getHeight()) / 2 - dp(84);
        panel.addView(list, new LinearLayout.LayoutParams(-1, Math.max(dp(96), available)));
        placeResults = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        list.setAdapter(placeResults);
        list.setOnItemClickListener((parent, v, pos, id) -> {
            if (busy) return;
            PhoneStore.PlaceName item = placeResults.getItem(pos);
            keyboardOff();
            work(() -> {
                JSONObject place = db.place(item.id());
                ui(() -> {
                    browsePlace = place;
                    selectedPlace = item.id();
                    details.setVisibility(View.VISIBLE);
                    geometry(place.optJSONObject("geometry"), place.optJSONArray("center"), AtlasView.GREEN);
                    map.fitPlace(place.optJSONArray("center"));
                });
            }, () -> message(item.name()));
        });
        search.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            public void afterTextChanged(android.text.Editable s) {
                query = s.toString();
                filterPlaces();
            }
            public void onTextChanged(CharSequence s, int start, int before, int count) {}
        });
        if (placeNames == null) loadPlaceNames();
        else filterPlaces();
    }

    private void loadPlaceNames() {
        io.execute(() -> {
            var names = db.placeNames();
            ui(() -> {
                placeNames = names;
                if (tab.equals("browse")) filterPlaces();
            });
        });
    }

    private void filterPlaces() {
        if (placeNames == null || placeResults == null) return;
        String needle = query.trim().toLowerCase(Locale.ROOT);
        placeResults.setNotifyOnChange(false);
        placeResults.clear();
        for (var item : placeNames) {
            if ((browseKind.isEmpty() || browseKind.equals(item.kind())) && item.searchName().contains(needle))
                placeResults.add(item);
        }
        placeResults.notifyDataSetChanged();
    }
}
