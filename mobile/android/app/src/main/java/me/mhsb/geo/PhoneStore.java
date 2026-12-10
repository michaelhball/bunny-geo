package me.mhsb.geo;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The app's own database (bunny-geo.db) and the study collection that is open on this phone.
 * Signed out, the phone studies an unlinked collection. Signed in, it studies the account's
 * collection on this phone, which ReviewUploads keeps in step with the server.
 */
final class PhoneStore extends SQLiteOpenHelper {
    final Context appContext;
    private String deviceId;
    // The open collection studies the signed-in account and syncs with it.
    private boolean accountProfile;
    // A study request changed the signed-out collection since the last progress backup.
    private volatile boolean progressChanged;
    private DeviceStudy device;
    private Journal journal;
    private final String apiUrl;
    final boolean requireAccount;
    final ServerClient server;
    volatile StudySignIn signIn;
    final SavedSignIn credentials;
    final OfflineStudy offline = new OfflineStudy(this);
    final ReviewUploads uploads = new ReviewUploads(this);
    static boolean hosted() { return BuildConfig.API_URL.startsWith("https://"); }

    PhoneStore(Context context) {
        this(context, BuildConfig.API_URL, hosted());
    }
    PhoneStore(Context context, String apiUrl, boolean requireAccount) {
        super(context, "bunny-geo.db", null, 5);
        appContext = context.getApplicationContext();
        this.apiUrl = apiUrl;
        this.requireAccount = requireAccount;
        server = new ServerClient(this, apiUrl, requireAccount);
        credentials = new SavedSignIn(context);
        setWriteAheadLoggingEnabled(true);
    }
    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE state (id TEXT PRIMARY KEY, value BLOB NOT NULL)");
        db.execSQL("CREATE TABLE places (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, center "
                   + "TEXT, geometry BLOB)");
        db.execSQL("CREATE INDEX names ON places(name COLLATE NOCASE)");
        OfflineStudy.create(db);
        createProfiles(db);
    }
    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) OfflineStudy.create(db);
        if (oldVersion < 3) createProfiles(db);
        if (oldVersion >= 2 && oldVersion < 4) db.execSQL("ALTER TABLE offline_cards ADD COLUMN progress BLOB");
        if (oldVersion >= 3 && oldVersion < 5) db.execSQL("ALTER TABLE device_profiles ADD COLUMN pulled INTEGER");
        // The browse tab reads places from the open collection, so the downloaded copy goes.
        if (oldVersion < 5) appContext.deleteDatabase("atlas-cache.db");
    }
    // A profile's cursor is the last rating uploaded from it. "pulled" is set on the account's
    // own collection only: the last of the account's ratings it has taken from the server.
    private static void createProfiles(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE device_profiles(id TEXT PRIMARY KEY, account TEXT, cursor INTEGER NOT NULL DEFAULT 0, "
            + "finished INTEGER NOT NULL DEFAULT 0, pulled INTEGER)");
        db.execSQL("CREATE UNIQUE INDEX unlinked_device ON device_profiles((1)) WHERE account IS NULL");
    }
    boolean onDevice() { return deviceId != null; }
    /** Whether the open collection is the signed-in account's. */
    boolean studiesAccount() { return accountProfile; }
    /** The account's collection is open, but its sign-in has ended. */
    boolean signInEnded() { return accountProfile && account() == null; }
    /** The open collection's profile, when it is the signed-in account's. */
    String accountProfile() { return accountProfile ? deviceId : null; }
    Journal journal() { return journal; }
    void openDevice() {
        SQLiteDatabase db = getWritableDatabase();
        boolean created = false;
        db.beginTransactionNonExclusive();
        try {
            try (Cursor row = db.rawQuery("SELECT id FROM device_profiles WHERE account IS NULL", null)) {
                if (row.moveToFirst()) deviceId = row.getString(0);
                else {
                    deviceId = java.util.UUID.randomUUID().toString();
                    db.execSQL("INSERT INTO device_profiles(id) VALUES(?)", new Object[]{deviceId});
                    created = true;
                }
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        journal = device = new DeviceStudy(appContext, deviceId);
        accountProfile = false;
        if (created) ProgressBackup.restore(appContext, device);
    }
    /**
     * Opens the signed-in account's collection on this phone. The first time, the collection
     * linked at this sign-in becomes the account's, or a fresh one when none was linked.
     */
    void openAccount() {
        String owner = account();
        if (owner == null) throw new IllegalStateException("Sign in before opening the account's collection.");
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            deviceId = null;
            try (Cursor row = db.rawQuery("SELECT id FROM device_profiles WHERE account=? ORDER BY pulled IS NULL, rowid DESC LIMIT 1",
                    new String[]{owner})) {
                if (row.moveToFirst()) deviceId = row.getString(0);
            }
            if (deviceId == null) {
                deviceId = java.util.UUID.randomUUID().toString();
                db.execSQL("INSERT INTO device_profiles(id,account) VALUES(?,?)", new Object[]{deviceId, owner});
            }
            // The account's collection keeps uploading its new ratings.
            db.execSQL("UPDATE device_profiles SET pulled=coalesce(pulled,0), finished=0 WHERE id=?", new Object[]{deviceId});
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        journal = device = new DeviceStudy(appContext, deviceId);
        accountProfile = true;
    }
    /** Saves the signed-out collection's progress for Android's backup service, if it changed. */
    synchronized void saveProgressBackup() throws IOException {
        if (!onDevice() || accountProfile || !progressChanged) return;
        progressChanged = false;
        try {
            ProgressBackup.save(appContext, device);
        } catch (IOException | RuntimeException e) {
            progressChanged = true;
            throw e;
        }
    }
    @Override public synchronized void close() {
        if (device != null) { device.close(); device = null; }
        journal = null;
        super.close();
    }
    static byte[] pack(String text) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (GZIPOutputStream out = new GZIPOutputStream(bytes)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return bytes.toByteArray();
    }
    static String read(InputStream in) throws IOException {
        try (BufferedReader reader =
                 new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            char[] buf = new char[8192];
            StringBuilder text = new StringBuilder();
            int n;
            while ((n = reader.read(buf)) != -1) text.append(buf, 0, n);
            return text.toString();
        }
    }
    static String unpack(byte[] bytes) throws IOException {
        return read(new GZIPInputStream(new ByteArrayInputStream(bytes)));
    }
    /** The open collection, as the key its saved question and totals are kept under. */
    String scope() {
        return onDevice() ? "device/" + deviceId : null;
    }
    /** The signed-in account as the server's address and the account's key, or null when signed out. */
    String account() {
        if (!requireAccount) return apiUrl + "#local";
        StudySignIn login = signIn;
        return login != null && login.active() ? apiUrl + "#" + login.account : null;
    }
    private String stateKey(String id) {
        if (!requireAccount || !(id.equals("stats") || id.equals("session")))
            return id;
        String scope = scope();
        return scope == null ? null : scope + "/" + id;
    }

    void authorize(StudySignIn.Configuration config, StudySignIn.Tokens tokens) throws Exception {
        // Discover the same immutable account the web API uses before opening any cached data.
        HttpURLConnection c = server.connection("stats", "GET", null, tokens.id(), null);
        try {
            int status = c.getResponseCode();
            if (status == 401 || status == 403)
                throw new IOException("Access denied. Verify your invited email and sign in again.");
            if (status != 200)
                throw new IOException("Could not open your study account. Please try again.");
            String account = c.getHeaderField("X-Bunny-Geo-Account");
            StudySignIn login = new StudySignIn(config, tokens, account, credentials);
            if (onDevice() && !accountProfile) {
                JSONObject draft = state("session");
                if (draft.has("rating")) {
                    if (draft.has("pendingCheck"))
                        device.request("study/check", "POST", draft.getJSONObject("pendingCheck"));
                    device.request("study/rate", "POST", new JSONObject()
                        .put("token", draft.getString("token")).put("rating", draft.getInt("rating")));
                }
                // Commit ownership before any upload. An interrupted link can only resume for this account.
                getWritableDatabase().execSQL("UPDATE device_profiles SET account=? WHERE id=? AND account IS NULL",
                    new Object[]{apiUrl + "#" + account, deviceId});
                // The progress now belongs to the account. A later signed-out collection starts empty.
                ProgressBackup.file(appContext).delete();
            }
            login.activate();
            if (device != null) { device.close(); device = null; journal = null; deviceId = null; }
            accountProfile = false;
            signIn = login;
        } finally {
            c.disconnect();
        }
        // Send this phone's reviews and take the account's progress before the study screen opens.
        // A failure leaves the rest to the study screen, which tries again.
        try {
            openAccount();
            uploads.sync(true);
        } catch (Exception e) { android.util.Log.w("bunnygeo", "Could not sync the account after signing in", e); }
    }

    JSONObject state(String id) throws IOException, JSONException {
        String key = stateKey(id);
        if (key == null) return new JSONObject();
        JSONObject base = readState(key);
        if (onDevice() && id.equals("session") && base.has("token")) {
            JSONObject progress = readState(key + "/progress");
            if (base.getString("token").equals(progress.optString("token"))) {
                for (String field : PROGRESS_FIELDS) {
                    base.remove(field);
                    if (progress.has(field)) base.put(field,progress.get(field));
                }
            }
        }
        return base;
    }
    JSONObject readState(String key) throws IOException, JSONException {
        try (Cursor c = getReadableDatabase().rawQuery(
                 "SELECT value FROM state WHERE id=?", new String[] {key})) {
            return c.moveToFirst() ? new JSONObject(unpack(c.getBlob(0))) : new JSONObject();
        }
    }
    private static final String[] PROGRESS_FIELDS = {"pendingCheck","result","pins","strokes","rating","nextShuffle"};

    void saveStudyProgress(JSONObject session) throws IOException, JSONException {
        if (!onDevice()) {
            save("session",session);
            return;
        }
        JSONObject progress = new JSONObject(session,PROGRESS_FIELDS).put("token",session.getString("token"));
        writeState(stateKey("session") + "/progress",progress);
    }

    void save(String key, JSONObject value) throws IOException {
        String id = stateKey(key);
        if (id == null) throw new IOException("Sign in before saving a review.");
        if (onDevice() && key.equals("session")) {
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransactionNonExclusive();
            try {
                writeState(id,value);
                db.delete("state","id=?",new String[]{id+"/progress"});
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
        } else writeState(id,value);
    }
    void writeState(String id, JSONObject value) throws IOException {
        ContentValues row = new ContentValues();
        row.put("id", id);
        row.put("value", pack(value.toString()));
        getWritableDatabase().replaceOrThrow("state", null, row);
    }
    void clearSession() {
        String key = stateKey("session");
        if (key != null) getWritableDatabase().delete("state","id IN (?,?)", new String[]{key,key+"/progress"});
    }
    void saveAdvance(JSONObject next, JSONObject stats) throws IOException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            if (next.optJSONObject("card") == null) clearSession();
            else save("session", next);
            save("stats", stats);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
    void deleteState(String... keys) {
        SQLiteDatabase db = getWritableDatabase();
        for (String key : keys) db.delete("state", "id=?", new String[]{key});
    }
    /** The pull cursor of the account's collection on this phone. */
    long pulled(String profile) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT pulled FROM device_profiles WHERE id=?", new String[]{profile})) {
            return c.moveToFirst() ? c.getLong(0) : 0;
        }
    }
    void savePulled(String profile, long cursor) {
        getWritableDatabase().execSQL("UPDATE device_profiles SET pulled=max(pulled,?) WHERE id=?", new Object[]{cursor, profile});
    }
    /** The last rating of a profile that the server has. */
    long uploaded(String profile) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT cursor FROM device_profiles WHERE id=?", new String[]{profile})) {
            return c.moveToFirst() ? c.getLong(0) : 0;
        }
    }
    void savePullTime(String profile) throws IOException, JSONException {
        writeState("pulled/" + profile, new JSONObject().put("at", System.currentTimeMillis()));
    }
    /** The account's collection has not taken the account's progress yet, so it shows none of it. */
    boolean firstPullPending() {
        if (!accountProfile) return false;
        try (Cursor c = getReadableDatabase().rawQuery("SELECT 1 FROM state WHERE id=?", new String[]{"pulled/" + deviceId})) {
            return !c.moveToFirst();
        }
    }

    // Settings and card changes made on the account's collection wait here, one entry per
    // route with its fields merged, until the server has them.
    private void queueChange(String route, JSONObject body) throws IOException, JSONException {
        String key = "outbox/" + route;
        JSONObject change = readState(key);
        for (var keys = body.keys(); keys.hasNext();) {
            String field = keys.next();
            change.put(field, body.get(field));
        }
        writeState(key, change);
    }
    boolean hasOutbox() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT 1 FROM state WHERE id LIKE 'outbox/%' LIMIT 1", null)) {
            return c.moveToFirst();
        }
    }
    record Change(String route, byte[] saved) {}
    java.util.List<Change> outbox() {
        var changes = new java.util.ArrayList<Change>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,value FROM state WHERE id LIKE 'outbox/%' ORDER BY id", null)) {
            while (c.moveToNext()) changes.add(new Change(c.getString(0).substring(7), c.getBlob(1)));
        }
        return changes;
    }
    /** Removes a sent change, unless the phone changed the same route again since it was read. */
    void sent(Change change) {
        getWritableDatabase().execSQL("DELETE FROM state WHERE id=? AND value=?", new Object[]{"outbox/" + change.route(), change.saved()});
    }

    JSONObject api(String route, JSONObject body) throws IOException, JSONException {
        return request(route, body == null ? "GET" : "POST", body);
    }
    /** Answers a request from the open study collection. */
    JSONObject request(String route, String method, JSONObject body) throws IOException, JSONException {
        Journal open = journal;
        if (open == null) throw new IOException("Open a study collection first.");
        JSONObject reply = open.request(route, method, body);
        if (!"GET".equals(method)) {
            if (!accountProfile) progressChanged = true;
            else if ("PATCH".equals(method) && (route.equals("settings") || route.startsWith("cards/"))) queueChange(route, body);
        }
        return reply;
    }
    java.util.List<PlaceName> placeNames() {
        DeviceStudy open = device;
        return open == null ? java.util.List.of() : open.names();
    }
    JSONObject place(String id) throws JSONException, IOException {
        return request("places/" + id, "GET", null);
    }
}
