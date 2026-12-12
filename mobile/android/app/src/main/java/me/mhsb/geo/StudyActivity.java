package me.mhsb.geo;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.ColorDrawable;
import android.view.ViewGroup;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class StudyActivity extends WidgetActivity {
    static final Background io = new Background("study");
    PhoneStore db;
    private LinearLayout page, header, identity, tabs, body, side;
    private FrameLayout mapPane;
    private View headerRule;
    private Button sidebarToggle, mapCheck;
    private boolean pinQuestion, imeVisible;
    private boolean sidebarHidden;
    private android.window.OnBackInvokedCallback mapOnlyBack, gameBack;
    private boolean wide;
    private boolean studyMapPanel;
    private ListView browseList;
    LinearLayout panel;
    SettingsScreen settingsScreen;
    private StatsScreen statsScreen;
    private GamesScreen games;
    BrowseScreen browseScreen;
    StudyScreen study;
    private AtlasView map;
    private TextView notice;
    AccountScreen account;
    boolean restartingAccount;
    private String tab = "study";
    private String requestedTab;
    boolean busy;
    private boolean ready;
    boolean started, syncRequested;
    static final Background atlasIO = new Background("map");
    // The account's changes from other devices are taken when the app opens, and on a return
    // to it at most this often.
    private static final long PULL_INTERVAL = 10 * 60_000;
    private static long lastPull;
    private boolean pulling;
    private ScrollView scroll;
    private final class SidePanel extends LinearLayout {
        SidePanel() { super(StudyActivity.this); setOrientation(VERTICAL); }
        @Override protected void onMeasure(int width, int height) {
            if (!wide && mapPane.getVisibility() == VISIBLE) {
                int available = MeasureSpec.getSize(height);
                boolean browsing = tab.equals("browse");
                int cap = Math.round(available * (browsing ? .5f : .52f));
                if (studyMapPanel) {
                    // Reserve the same space for the prompt, feedback and recall buttons.
                    cap = Math.min(cap, dp(232 * getResources().getConfiguration().fontScale));
                }
                height = MeasureSpec.makeMeasureSpec(cap, studyMapPanel || browsing ? MeasureSpec.EXACTLY : MeasureSpec.AT_MOST);
            }
            super.onMeasure(width, height);
        }
    }

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        db = new PhoneStore(getApplicationContext());
        if (saved != null) {
            tab = saved.getString("tab", "study");
            sidebarHidden = saved.getBoolean("sidebarHidden");
        }
        page = column();
        page.setBackgroundColor(Color.WHITE);
        setContentView(page);
        page.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            boolean typing = android.os.Build.VERSION.SDK_INT >= 30
                ? insets.isVisible(WindowInsets.Type.ime()) : insets.getSystemWindowInsetBottom() > dp(100);
            if (imeVisible != typing) {
                imeVisible = typing;
                if (scroll != null) adaptLayout();
            }
            return insets;
        });
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        header = column();
        identity = row();
        identity.setGravity(Gravity.CENTER_VERTICAL);
        identity.setPadding(dp(16), 0, dp(12), 0);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.brand_mark);
        identity.addView(mark, dp(30), dp(30));
        TextView brand = label(getString(R.string.app_name), 20, true);
        brand.setPadding(dp(9), 0, dp(8), 0);
        identity.addView(brand, weight());
        account = new AccountScreen(this);
        header.addView(identity);
        tabs = row();
        if (PhoneStore.hosted())
            tabs.setVisibility(View.GONE);
        header.addView(tabs);
        page.addView(header);
        headerRule = new View(this);
        headerRule.setBackgroundColor(LINE);
        page.addView(headerRule, -1, dp(1));
        for (String dest : new String[]{"study", "browse", "games", "stats", "settings"}) {
            Button nav = immediateButton(tabs, dest, () -> requestTab(dest));
            nav.setLayoutParams(new LinearLayout.LayoutParams(0, -1, 1));
            nav.setPadding(0, 0, 0, 0);
            nav.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), null, new ColorDrawable(PAPER)));
        }
        settingsScreen = new SettingsScreen(this);
        statsScreen = new StatsScreen(this);
        map = new AtlasView(this);
        games = new GamesScreen(this,map);
        browseScreen = new BrowseScreen(this,map);
        if (saved != null) browseScreen.query = saved.getString("query", "");
        study = new StudyScreen(this,map);
        if (saved != null) {
            study.draft = saved.getString("draft", "");
            try {
                study.pins = new JSONArray(saved.getString("pins", "[]"));
                study.strokes = new JSONArray(saved.getString("strokes", "[]"));
            } catch (JSONException ignored) {
            }
        }
        body = row();
        page.addView(body, new LinearLayout.LayoutParams(-1, 0, 1));
        mapPane = new FrameLayout(this);
        body.addView(mapPane);
        mapPane.addView(map);
        addMapControls();
        side = new SidePanel();
        body.addView(side);
        scroll = new ScrollView(this);
        side.addView(scroll);
        panel = column();
        panel.setFocusableInTouchMode(true);
        scroll.addView(panel);
        adaptLayout();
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
                if (PhoneStore.hosted())
                    db.signIn = StudySignIn.restore(db.credentials);
                if (db.account() != null) db.openAccount(); else db.openDevice();
                JSONObject stored = db.state("session"), totals = db.state("stats");
                if (stored.has("card")) db.api("device/warm-grading",null);
                ui(() -> {
                    boolean dropDraft = PhoneStore.hosted()
                        && (saved == null || db.scope() == null
                            || !db.scope().equals(saved.getString("studyScope")));
                    study.load(dropDraft, stored, totals);
                });
            },
            () -> {
                ready = true;
                updateAccount();
                if (signedOut()) {
                    resumeDeviceStudy();
                    return;
                }
                if (tab.equals("study"))
                    study.renderStudy(true);
                else if (tab.equals("browse"))
                    openTab();
                else
                    retry(tab, this::openTab);
                syncWhenReady();
            });
    }
    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        adaptLayout();
    }
    private void adaptLayout() {
        Configuration config = getResources().getConfiguration();
        wide = config.orientation == Configuration.ORIENTATION_LANDSCAPE && config.screenWidthDp >= 480;
        header.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        identity.setLayoutParams(new LinearLayout.LayoutParams(wide ? -2 : -1, dp(48)));
        tabs.setLayoutParams(wide ? new LinearLayout.LayoutParams(0, dp(48), 1)
            : new LinearLayout.LayoutParams(-1, dp(48)));
        body.setOrientation(wide ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        mapPane.setLayoutParams(wide ? new LinearLayout.LayoutParams(0, -1, 1)
            : new LinearLayout.LayoutParams(-1, 0, 1));
        boolean mapped = mapPane.getVisibility() == View.VISIBLE;
        boolean mapOnly = wide && mapped && sidebarHidden;
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            if (mapOnly && mapOnlyBack == null) {
                mapOnlyBack = this::toggleSidebar;
                getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, mapOnlyBack);
            } else if (!mapOnly && mapOnlyBack != null) {
                getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(mapOnlyBack);
                mapOnlyBack = null;
            }
        }
        header.setVisibility(mapOnly || (wide && mapped && imeVisible) ? View.GONE : View.VISIBLE);
        headerRule.setVisibility(header.getVisibility());
        side.setVisibility(mapOnly ? View.GONE : View.VISIBLE);
        sidebarToggle.setVisibility(wide && mapped ? View.VISIBLE : View.GONE);
        sidebarToggle.setText(mapOnly ? "‹" : "›");
        sidebarToggle.setContentDescription(mapOnly ? "Show sidebar" : "Hide sidebar");
        updateMapCheck();
        int sideWidth = openSidebarWidth();
        side.setLayoutParams(new LinearLayout.LayoutParams(wide && mapped ? sideWidth : -1,
            !wide && mapped ? -2 : -1));
        side.setBackgroundColor(mapped ? PAPER : BACK);
        int gutter = mapped ? dp(wide ? 10 : 16) : Math.max(dp(16), dp((config.screenWidthDp - 680) / 2f));
        panel.setPadding(gutter, dp(12), gutter, dp(12));
        panel.setGravity(studyMapPanel && !wide ? Gravity.CENTER_VERTICAL : Gravity.TOP);
        scroll.setFillViewport(studyMapPanel);
        scroll.setLayoutParams(studyMapPanel ? new LinearLayout.LayoutParams(-1, 0, 1)
            : new LinearLayout.LayoutParams(-1, tab.equals("browse") ? -2 : -1));
    }
    void setMapVisible(boolean visible) {
        mapPane.setVisibility(visible ? View.VISIBLE : View.GONE);
        adaptLayout();
    }
    // The sidebar toggle's touch listener calls performClick when a touch ends without a drag.
    @SuppressLint("ClickableViewAccessibility")
    private void addMapControls() {
        LinearLayout controls = column();
        controls.setBackground(surface(PAPER, LINE, 7));
        controls.setElevation(dp(2));
        int size = dp(44);
        for (String symbol : new String[]{"+", "−"}) {
            boolean zoomIn = symbol.equals("+");
            Button control = button(controls, symbol, () -> map.zoomAt(zoomIn ? 2 : .5f, map.getWidth()/2f, map.getHeight()/2f));
            control.setContentDescription(zoomIn ? "Zoom in" : "Zoom out");
            control.setPadding(0,0,0,0);
            control.setTextSize(21);
            control.setLayoutParams(new LinearLayout.LayoutParams(size, size));
            control.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), null, new ColorDrawable(PAPER)));
        }
        FrameLayout.LayoutParams pos = new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.START);
        pos.setMargins(dp(10),dp(10),dp(10),0);
        mapPane.addView(controls,pos);

        LinearLayout edge = row();
        sidebarToggle = immediateButton(edge, "›", this::toggleSidebar);
        sidebarToggle.setPadding(0,0,0,0);
        sidebarToggle.setTextSize(24);
        sidebarToggle.setLayoutParams(new LinearLayout.LayoutParams(dp(44), dp(48)));
        sidebarToggle.setOnTouchListener(new View.OnTouchListener() {
            private float startX;
            private int startWidth;
            private boolean dragging;

            @Override public boolean onTouch(View view, MotionEvent event) {
                float distance = event.getRawX() - startX;
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = event.getRawX();
                        startWidth = sidebarHidden ? 0 : side.getWidth();
                        dragging = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        if (!dragging && Math.abs(distance) < ViewConfiguration.get(StudyActivity.this).getScaledTouchSlop()) return true;
                        dragging = true;
                        map.preserveDetailOnResize();
                        side.setVisibility(View.VISIBLE);
                        ViewGroup.LayoutParams lp = side.getLayoutParams();
                        lp.width = Math.max(0, Math.min(openSidebarWidth(), Math.round(startWidth - distance)));
                        side.setLayoutParams(lp);
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!dragging) view.performClick();
                        else {
                            if (Math.abs(distance) >= dp(24)) sidebarHidden = distance > 0;
                            map.preserveDetailOnResize();
                            if (sidebarHidden) keyboardOff();
                            adaptLayout();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        adaptLayout();
                        return true;
                    default: return true;
                }
            }
        });
        mapPane.addView(edge, new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER_VERTICAL|Gravity.END));

        LinearLayout actions = row();
        // A pin or trace question sets the label before the button shows.
        mapCheck = immediateButton(actions, "", () -> {
            if (!study.canCheck()) return;
            toggleSidebar();
            study.check(false);
        });
        primary(mapCheck);
        FrameLayout.LayoutParams actionPos = new FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM|Gravity.END);
        actionPos.setMargins(dp(10),0,dp(10),dp(16));
        mapPane.addView(actions, actionPos);
    }
    private int openSidebarWidth() {
        return dp(Math.max(168, Math.min(216, getResources().getConfiguration().screenWidthDp * .24f)));
    }
    void updateMapCheck() {
        mapCheck.setVisibility(wide && sidebarHidden && pinQuestion && tab.equals("study") ? View.VISIBLE : View.GONE);
        mapCheck.setEnabled(study.checkEnabled());
    }
    /** Marks the question as a pin or trace question, so the map shows its check button while the sidebar is hidden. */
    void showMapCheck(String label) {
        pinQuestion = true;
        mapCheck.setText(label);
        updateMapCheck();
    }
    private void toggleSidebar() {
        map.preserveDetailOnResize();
        keyboardOff();
        sidebarHidden = !sidebarHidden;
        adaptLayout();
    }
    // API 24–32 deliver Back here. Newer releases use the scoped callback in adaptLayout.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() {
        if (wide && sidebarHidden && mapPane.getVisibility() == View.VISIBLE) toggleSidebar();
        else if (games.playing()) games.open();
        else super.onBackPressed();
    }
    /** Lets Back return from an open game to the list of games, on API 33 and later. */
    void gameBack(boolean open) {
        if (android.os.Build.VERSION.SDK_INT < 33) return;
        if (open && gameBack == null) {
            gameBack = () -> games.open();
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, gameBack);
        } else if (!open && gameBack != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(gameBack);
            gameBack = null;
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        if (!account.signingIn) syncRequested = true;
        syncWhenReady();
    }
    @Override
    protected void onStop() {
        started = false;
        io.execute(() -> {
            try {
                db.saveProgressBackup();
                // The upload job sends what is left once the phone has a network.
                if (db.uploads.waiting()) ReviewUploadJob.schedule(getApplicationContext());
            } catch (Exception e) { android.util.Log.w("bunnygeo", "Could not save progress on leaving", e); }
        });
        super.onStop();
    }
    void syncWhenReady() {
        if (restartingAccount)
            return;
        openRequestedTab();
        if (!ready || !started || busy || !syncRequested) return;
        syncRequested = false;
        if (signedOut()) {
            resumeDeviceStudy();
            return;
        }
        syncAccount(false);
        // A restored question is already current. Its controls can accept input
        // immediately. An interrupted Check or rating still needs to finish below.
        if (tab.equals("study") && study.session.has("card") &&
            !study.session.has("pendingCheck") && !study.session.has("rating")) return;
        study.syncStudy();
    }
    /**
     * Sends what waits on this phone to the signed-in account and takes the account's changes
     * from other devices, behind the open screen. Unless forced, it runs at most every few minutes.
     */
    void syncAccount(boolean force) {
        if (pulling || !db.studiesAccount() || (!force && !db.firstPullPending()
                && System.currentTimeMillis() - lastPull < PULL_INTERVAL)) return;
        pulling = true;
        PhoneStore store = db;
        if (force) message("Syncing…");
        ReviewUploadJob.worker.execute(() -> {
            int conflicts = 0;
            Exception failure = null;
            try { conflicts = store.uploads.sync(true); }
            catch (Exception e) { failure = e; }
            if (failure == null) lastPull = System.currentTimeMillis();
            int overlaps = conflicts;
            Exception error = failure;
            ui(() -> {
                pulling = false;
                if (store != db || restartingAccount) return;
                if (signedOut()) { resumeDeviceStudy(); return; }
                if (error != null) {
                    android.util.Log.w("bunnygeo", "Could not sync the account", error);
                    if (force || store.firstPullPending()) message("Could not sync. " + error.getMessage());
                } else {
                    message("");
                    study.reportOverlaps(overlaps);
                }
                study.afterAccountSync();
            });
        });
    }
    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        study.rememberDraft();
        state.putString("studyScope", db.scope());
        state.putString("draft", study.draft);
        state.putString("tab", tab);
        state.putBoolean("sidebarHidden", sidebarHidden);
        state.putString("pins", study.pins.toString());
        state.putString("strokes", study.strokes.toString());
        state.putString("query", browseScreen.query);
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
    LinearLayout group(String title) {
        TextView heading = label(title,18,true);
        heading.setPadding(0,dp(16),0,dp(6));
        panel.addView(heading);
        LinearLayout card = column();
        card.setBackground(surface(PAPER,LINE,8));
        card.setPadding(dp(12),dp(3),dp(12),dp(3));
        panel.addView(card);
        return card;
    }
    void message(String t) {
        notice.setText(t);
        notice.setVisibility(t.isEmpty() ? View.GONE : View.VISIBLE);
    }
    void ui(Runnable r) {
        runOnUiThread(() -> {
            if (!restartingAccount && !isFinishing() && !isDestroyed())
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
            } catch (Throwable e) {
                ui(() -> {
                    busy = false;
                    updateAccount();
                    study.keepAfterFailure();
                    if (signedOut()) {
                        resumeDeviceStudy();
                    } else if (tab.equals("study")) {
                        study.renderStudy(false);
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
    boolean showing(String name) { return tab.equals(name); }
    /** Scrolls the side panel to centre a view that it hides, and leaves a visible one in place. */
    void showInPanel(View child) {
        if (!child.isLaidOut()) {
            child.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
                @Override public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
                    v.removeOnLayoutChangeListener(this);
                    v.post(() -> showInPanel(v));
                }
            });
            return;
        }
        int top = 0;
        for (View v = child; v != null && v != panel; v = (View) v.getParent()) top += v.getTop();
        int shown = scroll.getScrollY(), height = scroll.getHeight();
        if (top >= shown && top + child.getHeight() <= shown + height) return;
        scroll.smoothScrollTo(0, Math.max(0, top - (height - child.getHeight()) / 2));
    }
    JSONObject readRound(String region) throws Exception {
        return readGame("continent-game?region="+android.net.Uri.encode(region));
    }
    /** Reads a game from the phone's collection, off the main thread. */
    JSONObject readGame(String route) throws Exception {
        return db.api(route, null);
    }
    @Override boolean isWorking() { return busy; }
    void keyboardOff() {
        View v = getCurrentFocus();
        if (v != null)
            ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE))
                .hideSoftInputFromWindow(v.getWindowToken(), 0);
    }
    private void requestTab(String dest) {
        requestedTab = dest;
        study.queuedCheck = null;
        if (busy && !tab.equals(dest)) message("Opening " + dest + "…");
        openRequestedTab();
    }
    private void openRequestedTab() {
        if (requestedTab == null || busy || !ready || !started) return;
        if (signedOut()) {
            requestedTab = null;
            resumeDeviceStudy();
            return;
        }
        String dest = requestedTab;
        requestedTab = null;
        if (tab.equals(dest) && (dest.equals("study") || dest.equals("browse"))) return;
        if (!tab.equals(dest)) sidebarHidden = false;
        study.rememberDraft();
        keyboardOff();
        study.queuedCheck = null;
        tab = dest;
        message("");
        openTab();
    }
    void openTab() {
        gameBack(false);
        resetPanel();
        setMapVisible(!tab.equals("settings") && !tab.equals("stats"));
        map.clearGame();
        map.setRelief(tab.equals("browse") && browseScreen.relief);
        geometry(null,null,AtlasView.GREEN);
        map.setPins(new JSONArray());
        if (tab.equals("games")) games.open();
        else if (tab.equals("settings")) settingsScreen.open();
        else if (tab.equals("stats")) statsScreen.open();
        else if (tab.equals("browse"))
            browseScreen.open();
        else
            study.open();
    }
    void resetPanel() {
        resetPanel(false);
    }
    void resetPanel(boolean mapCard) {
        pinQuestion = false;
        updateMapCheck();
        if (studyMapPanel != mapCard) {
            studyMapPanel = mapCard;
            // An in-flight check or sync message belongs inside the reserved space.
            ((LinearLayout) notice.getParent()).removeView(notice);
            (mapCard ? side : page).addView(notice, -1, -2);
            adaptLayout();
        }
        if (browseList != null) {
            side.removeView(browseList);
            browseList = null;
        }
        panel.removeAllViews();
        study.clearControls();
        map.onTap = null;
        map.onMovePin = null;
        map.onStroke = null;
        scroll.scrollTo(0, 0);
        for (int i = 0; i < tabs.getChildCount(); i++) {
            Button b = (Button) tabs.getChildAt(i);
            b.setTypeface(Typeface.DEFAULT, b.getText().equals(tab) ? Typeface.BOLD : Typeface.NORMAL);
            boolean active = b.getText().equals(tab);
            b.setSelected(active);
            b.setTextColor(active ? INK : MUTED);
            android.graphics.drawable.Drawable indicator = new ColorDrawable(active ? ACCENT : Color.TRANSPARENT);
            indicator.setBounds(0, 0, dp(34), dp(2));
            b.setCompoundDrawables(null, null, null, indicator);
        }
    }
    /** Shows a list below the side panel, until the panel is next cleared. */
    void addPanelList(ListView list) {
        browseList = list;
        side.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
    }
    void geometry(JSONObject g, JSONArray center, int tone) {
        try {
            map.highlight(g, center, tone);
        } catch (JSONException e) {
            message("Could not draw this shape.");
        }
    }
    /** The account's sign-in ended while its collection was open. */
    boolean signedOut() {
        return db.signInEnded();
    }
    private void updateAccount() {
        tabs.setVisibility(signedOut() ? View.GONE : View.VISIBLE);
    }
    void resumeDeviceStudy() {
        // Expired cloud credentials leave pending work under its original account.
        if (!restartingAccount && db.signIn != null && !db.signIn.active()) restartAccount();
    }
    void restartAccount() {
        restartingAccount = true;
        study.reset();
        tab = "study";
        requestedTab = null;
        panel.removeAllViews();
        recreate();
    }
    void request(String route, String method, JSONObject body, java.util.function.Consumer<JSONObject> done) {
        JSONObject[] response = new JSONObject[1];
        work(() -> response[0] = db.request(route, method, body), () -> {
            if (method.equals("PATCH") && (route.equals("settings") || route.startsWith("cards/"))) {
                browseScreen.placeNames = null;
                if (db.studiesAccount()) ReviewUploadJob.schedule(getApplicationContext());
            }
            done.accept(response[0]);
        });
    }

    void retry(String title, Runnable reload) {
        resetPanel();
        panel.addView(label(title, 22, true));
        button(panel, "Reload", reload);
    }
}
