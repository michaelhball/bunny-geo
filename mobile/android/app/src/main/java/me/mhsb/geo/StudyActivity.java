package me.mhsb.geo;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.graphics.drawable.ColorDrawable;
import android.view.ViewGroup;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import java.util.Locale;
import java.util.TreeSet;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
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
    static final int INK = 0xff173540, MUTED = 0xff766d60, ACCENT = 0xff0b4f6c, LINE = 0xffe5e1dc, PAPER = 0xffffffff, BACK = 0xfff4efe5;
    private static final ExecutorService io = Executors.newSingleThreadExecutor();
    private final String shuffle = UUID.randomUUID().toString();
    private PhoneStore db;
    private LinearLayout page, header, identity, tabs, body, side;
    private FrameLayout mapPane;
    private View headerRule;
    private Button sidebarToggle, mapCheck;
    private boolean pinQuestion, imeVisible;
    private boolean sidebarHidden;
    private android.window.OnBackInvokedCallback mapOnlyBack;
    private boolean wide;
    private boolean studyMapPanel;
    private ListView browseList;
    LinearLayout panel;
    private SettingsScreen settingsScreen;
    private StatsScreen statsScreen;
    private ContinentScreen games;
    private AtlasView map;
    private TextView notice;
    private EditText entry;
    private Button check;
    private SignInScreen loginScreen;
    private boolean restartingAccount;
    private JSONObject session = new JSONObject(), stats = new JSONObject();
    private OfflineStudy.Snapshot savedCards = OfflineStudy.Snapshot.empty();
    private android.net.ConnectivityManager connectivity;
    private android.net.ConnectivityManager.NetworkCallback networkCallback;
    private JSONObject preview, queuedCheck, preparedNext;
    private String preparedFor;
    private long previewShownAt;
    private JSONArray pins = new JSONArray();
    private String tab = "study", draft = "", query = "", browseKind = "", selectedPlace = "";
    private String requestedTab;
    private List<PhoneStore.PlaceName> placeNames;
    private ArrayAdapter<PhoneStore.PlaceName> placeResults;
    private JSONObject browsePlace;
    private JSONObject answerShown;
    // About the website's closest zoom for a place shown with its surroundings.
    private static final float IDENTIFY_ZOOM = 20;
    private boolean relief;
    private boolean busy, ready, started, syncRequested, signingIn, downloadingPlaces;
    private static final ExecutorService atlasIO = Executors.newSingleThreadExecutor();
    private final android.os.Handler syncTimer = new android.os.Handler(android.os.Looper.getMainLooper());
    private boolean continueStudy;
    private final Runnable flushReviews = () -> { syncRequested = true; syncWhenReady(); };
    private boolean offlineSyncing;
    private static final ExecutorService catalogIO = Executors.newSingleThreadExecutor();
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
            draft = saved.getString("draft", "");
            tab = saved.getString("tab", "study");
            query = saved.getString("query", "");
            sidebarHidden = saved.getBoolean("sidebarHidden");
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
        mark.setImageResource(R.mipmap.ic_launcher);
        identity.addView(mark, dp(30), dp(30));
        TextView brand = label(getString(R.string.app_name), 20, true);
        brand.setPadding(dp(9), 0, dp(8), 0);
        identity.addView(brand, weight());
        loginScreen = new SignInScreen(this);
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
        games = new ContinentScreen(this,map);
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
                if (PhoneStore.hosted() && db.signIn == null) db.openDevice();
                JSONObject stored = db.state("session"), totals = db.state("stats");
                if (db.onDevice() && stored.has("card")) db.api("device/warm-grading",null);
                var savedPack = db.offline.read(db.scope(),System.currentTimeMillis());
                ui(() -> {
                    if (PhoneStore.hosted()
                        && (saved == null || db.scope() == null
                            || !db.scope().equals(saved.getString("studyScope")))) {
                        draft = "";
                        pins = new JSONArray();
                    }
                    session = stored;
                    savedCards = savedPack;
                    stats = totals;
                    JSONObject current = visibleQuestion();
                    if (current.has("pins"))
                        pins = current.optJSONArray("pins");
                });
            },
            () -> {
                ready = true;
                if (!db.onDevice() && db.scope() != null) preloadSavedCards(db.scope(),savedCards);
                updateAccount();
                if (signedOut()) {
                    resumeDeviceStudy();
                    return;
                }
                if (tab.equals("study"))
                    renderStudy(true);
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
    private void setMapVisible(boolean visible) {
        mapPane.setVisibility(visible ? View.VISIBLE : View.GONE);
        adaptLayout();
    }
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
        mapCheck = immediateButton(actions, "Check pin", () -> {
            if (check == null || !check.isEnabled() || (busy && preview == null) || queuedCheck != null) return;
            toggleSidebar();
            check(false);
        });
        primary(mapCheck);
        FrameLayout.LayoutParams actionPos = new FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM|Gravity.END);
        actionPos.setMargins(dp(10),0,dp(10),dp(16));
        mapPane.addView(actions, actionPos);
    }
    private int openSidebarWidth() {
        return dp(Math.max(168, Math.min(216, getResources().getConfiguration().screenWidthDp * .24f)));
    }
    private void updateMapCheck() {
        mapCheck.setVisibility(wide && sidebarHidden && pinQuestion && tab.equals("study") ? View.VISIBLE : View.GONE);
        mapCheck.setEnabled(check != null && check.isEnabled() && queuedCheck == null);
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
        else super.onBackPressed();
    }

    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        connectivity = getSystemService(android.net.ConnectivityManager.class);
        networkCallback = new android.net.ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(android.net.Network network) {
                ui(() -> {
                    if (started && ready && !offlineSyncing && !db.onDevice() && db.scope() != null) {
                        syncRequested = true;
                        syncWhenReady();
                    }
                });
            }
        };
        connectivity.registerDefaultNetworkCallback(networkCallback);
        if (!signingIn) syncRequested = true;
        syncWhenReady();
    }
    @Override
    protected void onStop() {
        started = false;
        syncTimer.removeCallbacks(flushReviews);
        connectivity.unregisterNetworkCallback(networkCallback);
        super.onStop();
    }
    private void syncWhenReady() {
        if (restartingAccount)
            return;
        openRequestedTab();
        if (!ready || !started || busy) return;
        if (continueStudy && tab.equals("study") && !visibleQuestion().has("card") && savedCards.available() > 0) {
            startSaved();
            return;
        }
        if (offlineSyncing || !syncRequested) return;
        syncRequested = false;
        if (signedOut()) {
            resumeDeviceStudy();
            return;
        }
        // A restored local question is already current. Its controls can accept input
        // immediately. An interrupted Check or rating still needs to finish below.
        if (db.onDevice() && tab.equals("study") && session.has("card") &&
            !session.has("pendingCheck") && !session.has("rating")) return;
        if (!db.onDevice() && PhoneStore.hosted() && connectivity.getActiveNetwork() == null) return;
        if (!db.onDevice() && !session.has("card")) {
            syncSavedInBackground();
            return;
        }
        syncStudy();
    }
    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        rememberDraft();
        state.putString("studyScope", db.scope());
        state.putString("draft", draft);
        state.putString("tab", tab);
        state.putBoolean("sidebarHidden", sidebarHidden);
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
    LinearLayout column() {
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
            v.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        if (size >= 19) v.setLetterSpacing(-.03f);
        v.setPadding(0,dp(3),0,dp(3));
        return v;
    }
    Button button(LinearLayout parent, String name, Runnable click) {
        return immediateButton(parent, name, () -> { if (!busy) click.run(); });
    }
    private Button immediateButton(LinearLayout parent, String name, Runnable click) {
        return actionButton(parent, name, v -> click.run());
    }
    private Button actionButton(LinearLayout parent, String name, View.OnClickListener click) {
        Button v = new Button(this, null, android.R.attr.borderlessButtonStyle);
        v.setText(name);
        v.setAllCaps(false);
        v.setMinWidth(0);
        v.setMinimumWidth(0);
        v.setTextColor(INK);
        v.setTextSize(14);
        v.setMinHeight(dp(44));
        v.setPadding(dp(12),dp(5),dp(12),dp(5));
        v.setLetterSpacing(0);
        v.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        styleButton(v,PAPER,LINE,INK);
        v.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(parent.getOrientation()==LinearLayout.VERTICAL ? -1 : -2,-2);
        if (parent.getOrientation()==LinearLayout.VERTICAL) lp.topMargin=dp(6);
        else lp.setMarginStart(dp(4));
        parent.addView(v,lp);
        return v;
    }
    GradientDrawable surface(int fill, int edge, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(radius));
        if (edge != Color.TRANSPARENT) shape.setStroke(dp(1), edge);
        return shape;
    }
    void styleButton(Button b, int fill, int edge, int ink) {
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), surface(fill, edge, 6), null));
        b.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled},{}},new int[]{0xff8c8273,ink}));
    }
    EditText field(String hint) {
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setHint(hint);
        input.setTextColor(INK);
        input.setHintTextColor(MUTED);
        input.setTextSize(16);
        input.setPadding(dp(12),dp(6),dp(12),dp(6));
        input.setMinHeight(dp(48));
        StateListDrawable outline = new StateListDrawable();
        outline.addState(new int[]{android.R.attr.state_focused}, surface(PAPER,ACCENT,6));
        outline.addState(new int[]{}, surface(PAPER,LINE,6));
        input.setBackground(outline);
        input.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        return input;
    }
    EditText answerField(String hint) {
        EditText input = field(hint);
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        return input;
    }
    private void countLabel(LinearLayout row, String text, int color) {
        SpannableString value = new SpannableString("●  " + text);
        value.setSpan(new ForegroundColorSpan(color), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        TextView label = label("",13,false);
        label.setText(value);
        label.setPadding(0,dp(6),dp(14),dp(8));
        row.addView(label);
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
    void menuRow(LinearLayout card, String title, String value, Runnable action) {
        if (card.getChildCount()>0) {
            View line = new View(this);
            line.setBackgroundColor(LINE);
            card.addView(line,-1,dp(1));
        }
        LinearLayout row = row();
        row.setMinimumHeight(dp(48));
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setFocusable(true);
        row.setBackground(new RippleDrawable(ColorStateList.valueOf(0x180b4f6c),null,new ColorDrawable(PAPER)));
        row.addView(label(title,15,true),weight());
        TextView end = label(value.isEmpty() ? "›" : value+"   ›",14,false);
        end.setPadding(dp(10),0,0,0);
        end.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.setContentDescription(value.isEmpty() ? title : title+", "+value);
        row.addView(end);
        row.setOnClickListener(v -> { if (!busy) action.run(); });
        card.addView(row);
    }
    void primary(Button b) {
        styleButton(b,ACCENT,ACCENT,PAPER);
    }
    void message(String t) {
        notice.setText(t);
        notice.setVisibility(t.isEmpty() ? View.GONE : View.VISIBLE);
    }
    private void ui(Runnable r) {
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
            } catch (Exception e) {
                ui(() -> {
                    busy = false;
                    updateAccount();
                    if (preview != null) {
                        preview = queuedCheck = null;
                        pins = session.optJSONArray("pins");
                        if (pins == null) pins = new JSONArray();
                        draft = "";
                    } else if (tab.equals("study")) rememberDraft();
                    if (signedOut()) {
                        resumeDeviceStudy();
                    } else if (tab.equals("study")) {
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
        return db.api("continent-game?region="+android.net.Uri.encode(region), null);
    }
    boolean isWorking() { return busy; }
    void keyboardOff() {
        View v = getCurrentFocus();
        if (v != null)
            ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE))
                .hideSoftInputFromWindow(v.getWindowToken(), 0);
    }
    private void requestTab(String dest) {
        requestedTab = dest;
        queuedCheck = null;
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
        rememberDraft();
        keyboardOff();
        queuedCheck = null;
        tab = dest;
        if (!dest.equals("study")) continueStudy = false;
        message("");
        openTab();
    }
    private void openTab() {
        resetPanel();
        setMapVisible(!tab.equals("settings") && !tab.equals("stats"));
        map.clearGame();
        map.setRelief(tab.equals("browse") && relief);
        geometry(null,null,AtlasView.GREEN);
        map.setPins(new JSONArray());
        if (tab.equals("games")) games.open();
        else if (tab.equals("settings")) settingsScreen.open();
        else if (tab.equals("stats")) statsScreen.open();
        else if (tab.equals("browse"))
            browse();
        else if (visibleQuestion().has("card"))
            renderStudy(true);
        else
            refresh();
    }
    void resetPanel() {
        resetPanel(false);
    }
    private void resetPanel(boolean mapCard) {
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
        entry = null;
        check = null;
        map.onTap = null;
        map.onMovePin = null;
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
    private void geometry(JSONObject g, JSONArray center, int tone) {
        try {
            map.highlight(g, center, tone);
        } catch (JSONException e) {
            message("Could not draw this shape.");
        }
    }
    private boolean signedOut() {
        return PhoneStore.hosted() && db.scope() == null;
    }
    private void updateAccount() {
        tabs.setVisibility(signedOut() ? View.GONE : View.VISIBLE);
    }
    private void resumeDeviceStudy() {
        // Expired cloud credentials leave pending work under its original account.
        if (!restartingAccount && db.signIn != null && !db.signIn.active()) restartAccount();
    }
    void signInPassword(String email, String password) {
        keyboardOff();
        work(() -> {
            var config = StudySignIn.configuration();
            db.authorize(config, StudySignIn.password(config, email, password));
        }, this::restartAccount);
    }
    void signInGoogle() {
        if (busy)
            return;
        busy = signingIn = true;
        GoogleSignIn.start(this, this::runOnUiThread,
            token -> ui(() -> {
                busy = signingIn = false;
                work(() -> {
                    var config = StudySignIn.configuration();
                    db.authorize(config, StudySignIn.google(config, token));
                }, this::restartAccount);
            }),
            error -> ui(() -> {
                busy = signingIn = false;
                message(error);
            }));
    }
    private static final String PRIVACY_URL = "https://github.com/michaelhball/bunny-geo/blob/main/PRIVACY.md";
    private void openPrivacy(String section) {
        try {
            startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,
                android.net.Uri.parse(PRIVACY_URL + section)));
        } catch (android.content.ActivityNotFoundException e) {
            message("Open the privacy policy at " + PRIVACY_URL);
        }
    }
    void addSettingsLinks() {
        if (PhoneStore.hosted()) menuRow(group("Account"), "Cloud", "", this::cloudSettings);
        menuRow(group("About"), "Privacy policy", "", () -> openPrivacy(""));
    }
    void cloudSettings() {
        resetPanel();
        panel.addView(label("Cloud", 23, true));
        if (db.onDevice()) {
            panel.addView(label("Your study history is saved on this device. Link an invited account to add these reviews to your cloud history.", 15, false));
            button(panel, "Link an invited account", loginScreen::open);
        } else {
            button(panel, "Sign out", () -> work(() -> {
                if (db.signIn != null) db.signIn.close();
                db.signIn = null;
            }, this::restartAccount));
        }
        button(panel, "Request account deletion", () -> openPrivacy("#delete-your-account-and-synced-data"));
        button(panel, "Back to settings", settingsScreen::open);
    }
    private void restartAccount() {
        restartingAccount = true;
        resetStudyAccount();
        tab = "study";
        requestedTab = null;
        panel.removeAllViews();
        recreate();
    }
    private void resetStudyAccount() {
        session = new JSONObject(); stats = new JSONObject(); savedCards = OfflineStudy.Snapshot.empty();
        preview = queuedCheck = null;
        draft = "";
        pins = new JSONArray();
    }
    private JSONObject visibleQuestion() {
        if (savedCards.active().has("card")) return savedCards.active();
        return preview == null ? session : preview;
    }
    private void updateSavedCards(String scope) throws Exception {
        var state = db.offline.read(scope,System.currentTimeMillis());
        preloadSavedCards(scope,state);
        ui(() -> { if (java.util.Objects.equals(scope,db.scope())) savedCards = state; });
    }
    private void preloadSavedCards(String scope, OfflineStudy.Snapshot state) {
        atlasIO.execute(() -> {
            try (PhoneStore reader = new PhoneStore(getApplicationContext())) {
                db.warmGrading();
                boolean answering = state.active().has("card") && !state.active().has("result");
                if (answering) db.preparePin(state.active());
                if (state.available() == 0) return;
                reader.offline.prompts = db.offline.prompts;
                JSONObject next = reader.offline.warmNext(scope,System.currentTimeMillis());
                if (!answering && next != null) db.preparePin(next);
            } catch (Exception e) { android.util.Log.w("bunnygeo","Could not preload study card",e); }
        });
    }
    private void reportOverlaps(int count) {
        if (count > 0) message("Offline reviews synced. A newer schedule was kept for " + count + (count==1 ? " card." : " cards."));
    }
    private void syncSavedInBackground() {
        // Keep a slow upload off the executor that persists answers and paints the next card.
        String scope = db.scope();
        StudySignIn identity = db.signIn;
        offlineSyncing = true;
        ReviewUploadJob.worker.execute(() -> {
            Exception failure = null;
            int conflicts = 0;
            try (PhoneStore uploader = new PhoneStore(getApplicationContext())) {
                uploader.signIn = identity;
                uploader.offline.prompts = db.offline.prompts;
                conflicts = uploader.exchange(scope,shuffle,true);
            } catch (Exception e) { failure = e; }
            int overlaps = conflicts;
            Exception error = failure;
            ui(() -> io.execute(() -> {
                try {
                    var pack = db.offline.read(scope,System.currentTimeMillis());
                    preloadSavedCards(scope,pack);
                    JSONObject totals = db.state("stats");
                    ui(() -> {
                        offlineSyncing = false;
                        if (signedOut()) { resumeDeviceStudy(); return; }
                        if (!scope.equals(db.scope())) return;
                        savedCards = pack; stats = totals;
                        if (!busy && tab.equals("study") && !visibleQuestion().has("card")) {
                            if (continueStudy && pack.available() > 0) startSaved();
                            else {
                                continueStudy = false;
                                renderStudy(false);
                            }
                        }
                        if (error == null) {
                            reportOverlaps(overlaps);
                            downloadPlaces(false);
                        } else {
                            if (tab.equals("study") && !visibleQuestion().has("card"))
                                message("Cloud sync will retry. " + error.getMessage());
                            syncTimer.removeCallbacks(flushReviews);
                            if (started) syncTimer.postDelayed(flushReviews, 60_000);
                        }
                        syncWhenReady();
                    });
                } catch (Exception e) { ui(() -> { offlineSyncing = false; message(e.getMessage()); }); }
            }));
        });
    }
    private void syncStudy() {
        message(db.onDevice() ? "" : "Syncing…");
        boolean pending = session.has("pendingCheck") || session.has("rating");
        String visibleToken = visibleQuestion().optString("token");
        int[] conflicts = {0};
        String scope = db.scope();
        work(() -> {
            // Always reload after authorization: newly selected accounts have their own drafts.
            JSONObject stored = db.state("session");
            if (stored.has("card") && !session.has("card")) {
                ui(() -> {session = stored; syncRequested = true;});
                return;
            }
            if (!db.onDevice() && scope != null) {
                try {
                    conflicts[0] = db.syncOffline(scope);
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
            if (tab.equals("study")) {
                boolean changed = !visibleToken.equals(visibleQuestion().optString("token"));
                if (changed || !visibleQuestion().has("card") || pending || syncRequested) renderStudy(changed || pending || syncRequested);
            } else if (!tab.equals("browse")) {
                openTab();
            }
            reportOverlaps(conflicts[0]);
            if (!db.onDevice()) downloadPlaces(false);
        });
    }
    void request(String route, String method, JSONObject body, java.util.function.Consumer<JSONObject> done) {
        JSONObject[] response = new JSONObject[1];
        work(() -> response[0] = db.request(route, method, body), () -> {
            if (method.equals("PATCH") && (route.equals("settings") || route.startsWith("cards/"))) {
                if (db.onDevice()) placeNames = null;
                else {
                    String scope = db.scope();
                    ReviewUploadJob.worker.execute(() -> {
                        try (PhoneStore cache = new PhoneStore(getApplicationContext())) { cache.offline.discardReady(scope); }
                        ui(() -> { savedCards = new OfflineStudy.Snapshot(savedCards.active(),0,savedCards.pending()); flushReviews.run(); });
                    });
                }
            }
            done.accept(response[0]);
        });
    }

    void retry(String title, Runnable reload) {
        resetPanel();
        panel.addView(label(title, 22, true));
        button(panel, "Reload", reload);
    }

    private void refresh() {
        renderStudy(true);
        if (!db.onDevice() && !session.has("card")) { flushReviews.run(); return; }
        message(db.onDevice() ? "" : "Syncing…");
        work(this::downloadStats, () -> renderStudy(false));
    }
    private void downloadStats() throws Exception {
        JSONObject response = db.api("stats", null);
        db.save("stats", response);
        ui(() -> stats = response);
    }
    private void next() {
        keyboardOff();
        if (!db.onDevice()) {
            continueStudy = true;
            if (savedCards.available() > 0) startSaved();
            else if (PhoneStore.hosted() && connectivity.getActiveNetwork() == null)
                message("Connect to download more study cards.");
            else { message("Preparing study cards…"); if (!offlineSyncing) flushReviews.run(); }
            return;
        }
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
        JSONObject visible = visibleQuestion();
        JSONObject card = visible.optJSONObject("card"), result = visible.optJSONObject("result");
        String mode = card == null ? "" : card.optString("mode");
        boolean locating = mode.equals("locate"), identify = mode.equals("identify");
        resetPanel(locating || identify);
        if (card == null) {
            setMapVisible(true);
            geometry(null, null, AtlasView.GREEN);
            map.setPins(new JSONArray());
            if (frame)
                map.frame(null, null);
            LinearLayout heading = row();
            heading.setGravity(Gravity.CENTER_VERTICAL);
            panel.addView(heading);
            heading.addView(label("study", 23, true), weight());
            JSONObject counts = stats.optJSONObject("counts");
            if (counts != null) {
                heading.addView(label(stats.optInt("today") + " reviewed today", 13, false));
                LinearLayout counters = row();
                panel.addView(counters);
                countLabel(counters, counts.optInt("new") + " new", 0xff6084a0);
                countLabel(counters, counts.optInt("learning") + " learning", 0xffb67d45);
                countLabel(counters, counts.optInt("review") + " due", 0xff648a71);
            }
            if (savedCards.available() > 0) {
                primary(button(panel,"Start studying",this::startSaved));
            } else if (counts == null
                || counts.optInt("new") + counts.optInt("learning") + counts.optInt("review") > 0)
                primary(button(panel, "Start studying", this::next));
            else
                panel.addView(label("All caught up", 19, true));
            if (savedCards.pending() > 0) {
                panel.addView(label(savedCards.pending() + " offline " + (savedCards.pending()==1 ? "review" : "reviews") + " waiting to sync",14,false));
            }
            if (!db.onDevice())
                button(panel, "Sync", () -> { syncRequested = true; syncWhenReady(); });
            return;
        }
        boolean trace = card.optBoolean("trace");
        setMapVisible(locating || identify);
        JSONObject place = result == null ? card : result.optJSONObject("place");
        JSONObject shape = place.optJSONObject("geometry");
        if (result != null && result.optBoolean("reuseQuestionGeometry"))
            shape = questionGeometry(visible);
        geometry(shape, place.optJSONArray("center"),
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
        if (visible.has("pendingCheck") && result == null) {
            panel.addView(label("Answer saved on this phone", 20, true));
            button(panel, "Sync answer", this::syncAnswer);
            if (visible.has("offlinePlace"))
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
            LinearLayout title = row();
            title.setGravity(Gravity.CENTER_VERTICAL);
            title.addView(label(answerName, 23, true), weight());
            panel.addView(title);
            if (mode.equals("outline")) panel.addView(DeckVisuals.outline(this,card.optJSONObject("geometry")), -1, dp(200));
            if (facts != null && (mode.equals("flag") || mode.equals("fromFlag")))
                panel.addView(DeckVisuals.flag(this,facts.optString("flag"),"Correct flag"),-1,dp(120));
            if (mode.equals("define") || mode.equals("term")) panel.addView(label(place.optString("info"),16,false));
            if (!result.optString("example").isEmpty()) panel.addView(label(result.optString("example"),16,false));
            if (population != null) panel.addView(label(population.optString("cue"),16,false));
            panel.addView(label(result.optString("message"), 16, false));
            panel.addView(label("How well did you remember?", 13, false));
            // The ratings always show in full. A place fact opens over them on request.
            FrameLayout ratingArea = new FrameLayout(this);
            panel.addView(ratingArea, -1, -2);
            LinearLayout grid = column();
            ratingArea.addView(grid, -1, -2);
            LinearLayout ratings = null;
            int[] fills = {0xfffbf7f3,0xfffbfaf4,0xfff3f7f0,0xfff2f7f7};
            int[] inks = {0xff915e45,0xff79633a,0xff426c4b,0xff456e74};
            String[] names = {"Again", "Hard", "Good", "Easy"};
            JSONArray intervals = result.optJSONArray("intervals");
            for (int i = 0; i < 4; i++) {
                if (i % 2 == 0) { ratings = row(); grid.addView(ratings); }
                int grade = i + 1;
                JSONObject interval = intervals == null ? null : intervals.optJSONObject(i);
                Button b =
                    button(ratings, interval == null ? names[i] : names[i] + "\n" + formatInterval(interval), () -> rate(grade));
                styleButton(b, fills[i], LINE, inks[i]);
                b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
                LinearLayout.LayoutParams cell = weight();
                cell.setMargins(i%2==0?0:dp(4),dp(4),i%2==0?dp(4):0,0);
                b.setLayoutParams(cell);
            }
            JSONObject fact = result.optJSONObject("placeFact");
            if (fact != null) factOverRatings(title, ratingArea, grid, fact.optString("text"));
            if (db.onDevice() && !result.has("prepared")) prepareNext(visible.optString("token"));
            return;
        }
        String prompt = "Name the highlighted place";
        switch (mode) {
            case "locate": prompt = (trace ? "Trace " : "Find ") + card.optString("name"); break;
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
        LinearLayout heading = row();
        heading.setGravity(Gravity.CENTER_VERTICAL);
        panel.addView(heading);
        heading.addView(label(prompt, 20, true), weight());
        addQuestionMenu(heading, trace);
        if (mode.equals("population"))
            panel.addView(label(card.optString("area") + " · " + card.optInt("year") + " · Within 25% counts",16,false));
        if (!card.optString("hint").isEmpty()) panel.addView(label(card.optString("hint"),16,false));
        if (!card.optString("example").isEmpty()) panel.addView(label(card.optString("example"),16,false));
        boolean choice = mode.equals("flag") || mode.equals("define");
        LinearLayout answerRow = row();
        answerRow.setGravity(Gravity.CENTER_VERTICAL | Gravity.END);
        check = immediateButton(answerRow, locating && !trace ? "Check pin" : "Check", () -> check(false));
        check.setContentDescription(locating && !trace ? "Check pin" : "Check answer");
        check.setMinimumHeight(dp(48));
        StateListDrawable checkSurface = new StateListDrawable();
        checkSurface.addState(new int[]{-android.R.attr.state_enabled}, surface(0xfff1f2f0,LINE,8));
        checkSurface.addState(new int[]{}, surface(ACCENT,ACCENT,8));
        check.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff),checkSurface,null));
        check.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled},{}},new int[]{MUTED,PAPER}));
        LinearLayout.LayoutParams checkLayout = new LinearLayout.LayoutParams(-2,-2);
        checkLayout.setMarginStart(dp(8));
        check.setLayoutParams(checkLayout);
        check.setEnabled(locating ? pins.length() >= (trace ? 2 : 1) : !draft.trim().isEmpty());
        if (locating) {
            pinQuestion = true;
            mapCheck.setText(trace ? "Check trace" : "Check pin");
            updateMapCheck();
        }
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
                option.setOnCheckedChangeListener((b,on)->{ if (on) { draft=value; check.setEnabled(true); } });
            }
        } else if (locating) {
            String instruction = trace ? "Tap points along the feature" : "Tap the map to place a pin";
            String placedHint = trace && pins.length() == 1 ? "Tap another point" : "Drag to adjust";
            TextView guidance = label(pins.length() == 0 ? instruction : placedHint,15,false);
            answerRow.addView(guidance, 0, weight());
            map.onTap = (x, y) -> {
                if ((busy && preview == null) || queuedCheck != null) return;
                if (!trace)
                    pins = new JSONArray();
                pins.put(new JSONArray(java.util.Arrays.asList(x, y)));
                map.setPins(pins);
                guidance.setText(trace && pins.length() < 2 ? "Tap another point" : "Drag to adjust");
                check.setEnabled(pins.length() >= (trace ? 2 : 1));
                updateMapCheck();
            };
            map.onMovePin = (index, x, y) -> {
                if ((busy && preview == null) || queuedCheck != null || index >= pins.length()) return;
                try {
                    pins.put(index, new JSONArray(java.util.Arrays.asList(x, y)));
                } catch (JSONException e) {
                    throw new IllegalStateException(e);
                }
                map.postInvalidateOnAnimation();
            };
        } else {
            entry = answerField("Place name");
            entry.setHint(mode.equals("population") ? "Population, e.g. 250k" : mode.equals("term") ? "Word" : mode.equals("capital") ? "Capital" : "Place name");
            entry.setText(draft);
            answerRow.addView(entry, 0, weight());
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
        panel.addView(answerRow);
    }
    private void addQuestionMenu(LinearLayout heading, boolean trace) {
        Button more = actionButton(heading, "⋮", anchor -> {
            PopupMenu menu = new PopupMenu(this, anchor);
            menu.getMenu().add("Show answer").setOnMenuItemClickListener(item -> { check(true); return true; });
            if (trace && pins.length() > 0) menu.getMenu().add("Clear trace").setOnMenuItemClickListener(item -> {
                if ((!busy || preview != null) && queuedCheck == null) {
                    pins = new JSONArray();
                    renderStudy(false);
                }
                return true;
            });
            menu.getMenu().add("End session").setOnMenuItemClickListener(item -> {
                if (!busy && queuedCheck == null) new AlertDialog.Builder(this).setMessage("End this session?")
                    .setNegativeButton("Keep studying", null).setPositiveButton("End session", (d,w) -> end()).show();
                return true;
            });
            menu.show();
        });
        more.setContentDescription("Study options");
        more.setTextSize(22);
        more.setLayoutParams(new LinearLayout.LayoutParams(dp(48),dp(48)));
        more.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), null, null));
    }
    private String formatInterval(JSONObject i) {
        if (!i.isNull("days"))
            return i.optInt("days") + " d";
        int seconds = i.optInt("seconds");
        return seconds < 60 ? seconds + " s" : Math.round(seconds / 60f) + " min";
    }
    private void startSaved() {
        continueStudy = true;
        String scope = db.scope();
        if (scope == null) return;
        work(() -> {
            db.offline.start(scope,System.currentTimeMillis());
            updateSavedCards(scope);
        }, () -> {
            draft = ""; pins = new JSONArray();
            renderStudy(true);
            if (!savedCards.active().has("card")) message("The saved cards have expired. Download a fresh set.");
        });
    }
    private void end() {
        continueStudy = false;
        if (!db.onDevice()) syncRequested = true;
        if (savedCards.active().has("card")) {
            String scope = db.scope();
            work(() -> {
                db.offline.pause(scope,savedCards.active());
                updateSavedCards(scope);
            }, () -> {pins=new JSONArray(); draft=""; renderStudy(true);});
            return;
        }
        work(() -> db.clearSession(), () -> {
            session = new JSONObject();
            pins = new JSONArray();
            draft = "";
            refresh();
        });
    }
    private void check(boolean reveal) {
        if ((busy && preview == null) || queuedCheck != null) return;
        JSONObject visible = visibleQuestion();
        rememberDraft();
        keyboardOff();
        JSONObject card = visible.optJSONObject("card");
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
        long now = System.currentTimeMillis();
        long received = preview == null ? visible.optLong("receivedAt", now) : previewShownAt;
        JSONObject request = obj("token", visible.optString("token"), "answer", answer,
            "elapsedMs", Math.max(0L, now-received), "checkId", UUID.randomUUID().toString(),
            "previewShuffle", db.onDevice() ? null : shuffle);
        if (preview != null) {
            queuedCheck = request;
            if (entry != null) entry.setEnabled(false);
            if (check != null) check.setEnabled(false);
            updateMapCheck();
            message("Answer queued…");
        } else if (savedCards.active().has("card")) {
            String scope = db.scope();
            work(() -> {
                db.offline.check(scope,visible,request,pins);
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
        panel.postOnAnimationDelayed(() -> {
            if (isDestroyed() || restartingAccount || busy || !tab.equals("study") ||
                !token.equals(session.optString("token")) || !db.onDevice()) return;
            io.execute(() -> {
                try {
                    JSONObject next = db.api("device/next-preview",obj("token",token,"shuffle",shuffle));
                    ui(() -> { if (token.equals(preparedFor) && next.has("card")) preparedNext = next; });
                } catch (Exception e) { android.util.Log.d("bunnygeo","Next card will be selected on rating",e); }
            });
        },50);
    }
    private void saveCheck(JSONObject request) {
        boolean local = db.onDevice();
        work(() -> {
            JSONObject pending = copyFields(session).put("pendingCheck", request).put("pins", pins);
            db.saveStudyProgress(pending);
            ui(() -> session = pending);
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
        work(() -> {
            JSONObject answer = session.getJSONObject("pendingCheck").getJSONObject("answer");
            String feedback = answer.has("text") ? "Your answer was " + answer.getString("text") + ". " : "";
            JSONObject result = obj("selfGrade", true, "place", session.getJSONObject("offlinePlace"),
                "message", feedback + "Rate your recall. Your answer will be checked when you sync.");
            JSONObject revealed = copyFields(session).put("result", result);
            db.save("session", revealed);
            ui(() -> session = revealed);
        }, () -> renderStudy(false));
    }
    private void uploadAnswer() throws Exception {
        completeCheck(session);
    }
    private void completeCheck(JSONObject pending) throws Exception {
        JSONObject request = pending.getJSONObject("pendingCheck");
        boolean local = db.onDevice();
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
        JSONObject result = db.api(local ? "device/check" : "study/check", request);
        JSONObject checked = copyFields(pending).put("result",result);
        checked.remove("pendingCheck");
        db.saveStudyProgress(checked);
        ui(() -> session = checked);
    }
    private void syncAnswer() {
        message("Checking…");
        work(this::uploadAnswer, () -> renderStudy(false));
    }
    private void rate(int grade) {
        if (savedCards.active().has("card")) {
            String scope = db.scope();
            work(() -> {
                db.offline.rate(scope,savedCards.active(),grade,System.currentTimeMillis());
                ReviewUploadJob.schedule(getApplicationContext());
                updateSavedCards(scope);
            }, () -> {
                pins = new JSONArray(); draft = "";
                renderStudy(true);
                continueStudy = true;
                if (savedCards.pending() >= 4 || !savedCards.active().has("card") ||
                    (savedCards.available() <= 2 && savedCards.pending() >= 2)) {
                    syncTimer.removeCallbacks(flushReviews);
                    syncRequested = true;
                } else if (savedCards.pending() == 1) {
                    syncTimer.removeCallbacks(flushReviews);
                    syncTimer.postDelayed(flushReviews,30_000);
                }
            });
            return;
        }
        work(() -> {
            JSONObject pending = copyFields(session).put("rating", grade).put("nextShuffle", shuffle);
            db.saveStudyProgress(pending);
            ui(() -> session = pending);
        }, this::sendRating);
    }
    private void sendRating() {
        if (busy) return;
        JSONObject result = session.optJSONObject("result");
        preview = !db.onDevice() || result == null || !tab.equals("study") ? null : result.optJSONObject("prepared");
        if (preview == null && db.onDevice() && tab.equals("study") && session.optString("token").equals(preparedFor)) preview = preparedNext;
        if (preview != null) {
            draft = "";
            pins = new JSONArray();
            previewShownAt = System.currentTimeMillis();
            renderStudy(true);
        }
        message(db.onDevice() ? "Saving rating…" : "Syncing rating…");
        work(this::uploadRating, () -> {
            boolean matched = preview != null && preview.optString("token").equals(session.optString("token"));
            JSONObject early = queuedCheck;
            preview = queuedCheck = null;
            if (!tab.equals("study")) return;
            if (!matched) renderStudy(true);
            else if (early != null) saveCheck(early);
        });
    }
    private void uploadRating() throws Exception {
        JSONObject rated = session;
        if (rated.has("pendingCheck")) uploadAnswer();
        // An upgraded phone may still have one old server-issued question. Finish it once,
        // then switch to buffered study. A lost response can retry the same legacy token.
        if (!db.onDevice()) {
            db.api("study/rate",obj("token",rated.getString("token"),"rating",rated.getInt("rating")));
            db.clearSession();
            ui(() -> {
                session = new JSONObject(); pins = new JSONArray(); draft = "";
                continueStudy = tab.equals("study"); syncRequested = true;
            });
            return;
        }
        JSONObject saved = db.api("study/rate", obj("token", rated.getString("token"),
            "rating", rated.getInt("rating"), "nextShuffle", rated.optString("nextShuffle", shuffle), "offline", true));
        JSONObject next = saved.getJSONObject("next"), totals = saved.getJSONObject("stats");
        boolean matched = preview != null && preview.optString("token").equals(next.optString("token"));
        if (next.optJSONObject("card") != null) next.put("receivedAt", matched ? previewShownAt : System.currentTimeMillis());
        db.saveAdvance(next, totals);
        ui(() -> {
            session = next;
            stats = totals;
            if (!matched) {
                pins = new JSONArray();
                draft = "";
            }
        });
    }
    private void downloadPlaces(boolean force) {
        if (db.onDevice() || downloadingPlaces) return;
        downloadingPlaces = true;
        StudySignIn identity = db.signIn;
        String day = stats.optString("studyDay");
        int count = stats.optInt("places", -1);
        catalogIO.execute(() -> {
            try (PhoneStore store = new PhoneStore(getApplicationContext())) {
                store.signIn = identity;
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

    /** Adds a Fact button to the answer's title row that lays the fact over the rating buttons. */
    private void factOverRatings(LinearLayout title, FrameLayout area, View grid, String text) {
        TextView sheet = label(text, 15, false);
        sheet.setTextColor(INK);
        sheet.setPadding(dp(12), dp(8), dp(12), dp(8));
        sheet.setBackground(surface(0xfff7f4f0, LINE, 8));
        sheet.setElevation(dp(2));
        sheet.setVisibility(View.GONE);
        FrameLayout.LayoutParams cover = new FrameLayout.LayoutParams(-1, -2);
        cover.topMargin = dp(4);
        area.addView(sheet, cover);
        Button toggle = immediateButton(title, "Fact", () -> {});
        toggle.setTextColor(ACCENT);
        toggle.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), null, new ColorDrawable(Color.WHITE)));
        toggle.setMinHeight(dp(40));
        Runnable flip = () -> {
            boolean open = sheet.getVisibility() != View.VISIBLE;
            // The fact covers the ratings and grows past them when it is longer.
            if (open) sheet.setMinHeight(grid.getHeight() - dp(4));
            sheet.setVisibility(open ? View.VISIBLE : View.GONE);
            grid.setVisibility(open ? View.INVISIBLE : View.VISIBLE);
            toggle.setText(open ? "Hide fact" : "Fact");
        };
        toggle.setOnClickListener(v -> flip.run());
        sheet.setOnClickListener(v -> flip.run());
    }

    private void browse() {
        resetPanel();
        map.onTap = (longitude, latitude) -> map.pointAt(longitude, latitude);
        map.setPins(new JSONArray());
        geometry(null, null, AtlasView.GREEN);
        if (browsePlace == null) map.frame(null, null);
        else {
            geometry(browsePlace.optJSONObject("geometry"), browsePlace.optJSONArray("center"), AtlasView.GREEN);
            map.fitPlace(browsePlace.optJSONArray("center"));
        }
        LinearLayout tools = row();
        panel.addView(tools);
        EditText search = field("Search places");
        search.setHint("Search places");
        search.setSingleLine(true);
        search.setText(query);
        tools.addView(search, weight());
        if (!db.onDevice()) button(tools, "Sync places", () -> {
            keyboardOff();
            message("Downloading places…");
            downloadPlaces(true);
        });
        LinearLayout filters=row();
        panel.addView(filters);
        Button typeFilter=button(filters,browseKind.isEmpty()?"All types":browseKind,()->{
            TreeSet<String> types = new TreeSet<>();
            if (placeNames != null) for (var place : placeNames) types.add(place.kind());
            List<String> kinds = new ArrayList<>(types);
            kinds.add(0, "All types");
            new AlertDialog.Builder(this).setTitle("Place type").setItems(kinds.toArray(new String[0]),(dialog,i)->{
                browseKind=i==0?"":kinds.get(i); selectedPlace=""; browsePlace=null; browse();
            }).show();
        });
        typeFilter.setLayoutParams(weight());
        typeFilter.setSingleLine();
        typeFilter.setEllipsize(android.text.TextUtils.TruncateAt.END);
        Button terrain=button(filters,"Terrain",()->{});
        Button surface=button(panel,"3D terrain",this::regionalTerrain);
        surface.setVisibility(relief?View.VISIBLE:View.GONE);
        terrain.setText(relief?"Hide terrain":"Terrain");
        terrain.setOnClickListener(v->{ if(!busy) {
            relief=!relief; map.setRelief(relief); terrain.setText(relief?"Hide terrain":"Terrain");
            surface.setVisibility(relief?View.VISIBLE:View.GONE);
        }});
        Button details=button(panel,"Details and cards",()->placeDetails(selectedPlace));
        details.setVisibility(selectedPlace.isEmpty()?View.GONE:View.VISIBLE);
        ListView list = new ListView(this);
        browseList = list;
        side.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
        placeResults = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        list.setAdapter(placeResults);
        list.setOnItemClickListener((parent, v, pos, id) -> {
            if (busy) return;
            PhoneStore.PlaceName item = placeResults.getItem(pos);
            keyboardOff();
            map.clearLabel();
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
