package me.mhsb.geo;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.JsonReader;
import android.util.JsonWriter;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class PhoneStore extends SQLiteOpenHelper {
    private final Context appContext;
    private String deviceId;
    // A study request changed the signed-out collection since the last progress backup.
    private volatile boolean progressChanged;
    private DeviceStudy device, gradingCatalog;
    private JSONObject preparedPinPlace;
    private boolean closed;
    private final String apiUrl;
    private final boolean requireAccount;
    volatile StudySignIn signIn;
    final SavedSignIn credentials;
    final OfflineStudy offline = new OfflineStudy(this);
    static boolean hosted() { return BuildConfig.API_URL.startsWith("https://"); }

    PhoneStore(Context context) {
        this(context, BuildConfig.API_URL, hosted());
    }
    PhoneStore(Context context, String apiUrl, boolean requireAccount) {
        super(context, "bunny-geo.db", null, 4);
        appContext = context.getApplicationContext();
        this.apiUrl = apiUrl;
        this.requireAccount = requireAccount;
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
    }
    private static void createProfiles(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE device_profiles(id TEXT PRIMARY KEY, account TEXT, cursor INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0)");
        db.execSQL("CREATE UNIQUE INDEX unlinked_device ON device_profiles((1)) WHERE account IS NULL");
    }
    boolean onDevice() { return deviceId != null; }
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
        device = new DeviceStudy(appContext, deviceId);
        if (created) restoreProgress();
    }
    // A new collection on a phone that Android restored from a backup starts from the
    // saved progress. A failed restore leaves the new collection empty.
    private void restoreProgress() {
        java.io.File file = ProgressBackup.file(appContext);
        if (!file.exists()) return;
        try {
            JSONObject result = device.request("device/restore-progress", "POST", new JSONObject(ProgressBackup.read(file)));
            android.util.Log.i("bunnygeo", "Restored progress: " + result);
        } catch (Exception e) {
            android.util.Log.w("bunnygeo", "Could not restore the progress backup", e);
        }
    }
    /** Saves the signed-out collection's progress for Android's backup service, if it changed. */
    synchronized void saveProgressBackup() throws IOException {
        if (!onDevice() || !progressChanged) return;
        progressChanged = false;
        try {
            ProgressBackup.write(ProgressBackup.file(appContext), device.text("device/progress", "GET", null));
        } catch (IOException | RuntimeException e) {
            progressChanged = true;
            throw e;
        }
    }
    @Override public synchronized void close() {
        closed = true;
        if (device != null) { device.close(); device = null; }
        if (gradingCatalog != null) { gradingCatalog.close(); gradingCatalog = null; }
        if (placeCache != null) placeCache.close();
        super.close();
    }
    synchronized void warmGrading() throws JSONException {
        if (closed || gradingCatalog != null) return;
        // Kept separate from personal collections. Read-only reference data helps identify misplaced pins.
        gradingCatalog = new DeviceStudy(appContext,"00000000-0000-4000-8000-000000000000");
        gradingCatalog.request("device/warm-grading","GET",null);
    }

    synchronized void preparePin(JSONObject question) throws JSONException {
        JSONObject card = question.optJSONObject("card");
        if (closed || card == null || !question.has("feedback") || !"locate".equals(card.optString("mode"))) return;
        preparePinPlace(question.getJSONObject("offlinePlace"));
    }

    private void preparePinPlace(JSONObject place) throws JSONException {
        // The downloaded snapshot can contain account-specific edits. Reuse only this exact place.
        if (preparedPinPlace == place) return;
        warmGrading();
        gradingCatalog.request("device/prepare-pin","POST",place);
        preparedPinPlace = place;
    }

    synchronized JSONObject gradeDownloaded(JSONObject question, JSONObject answer) throws JSONException {
        warmGrading();
        String mode = question.getJSONObject("card").getString("mode");
        if (mode.equals("locate") && !answer.optBoolean("reveal")) {
            preparePinPlace(question.getJSONObject("offlinePlace"));
            return gradingCatalog.request("device/grade-pin","POST",answer);
        }
        JSONObject place = new JSONObject(question.getJSONObject("offlinePlace"),
            new String[]{"id","name","kind","aliases","info","population","region"});
        return gradingCatalog.request("device/grade","POST",new JSONObject()
            .put("mode",mode).put("place",place).put("answer",answer));
    }
    static byte[] pack(String text) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (GZIPOutputStream out = new GZIPOutputStream(bytes)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return bytes.toByteArray();
    }
    private static String read(InputStream in) throws IOException {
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
    String scope() {
        if (onDevice()) return "device/" + deviceId;
        if (!requireAccount)
            return apiUrl + "#local";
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
        HttpURLConnection c = connection("stats", "GET", null, tokens.id(), null);
        try {
            int status = c.getResponseCode();
            if (status == 401 || status == 403)
                throw new IOException("Access denied. Verify your invited email and sign in again.");
            if (status != 200)
                throw new IOException("Could not open your study account. Please try again.");
            String account = c.getHeaderField("X-Bunny-Geo-Account");
            StudySignIn login = new StudySignIn(config, tokens, account, credentials);
            if (onDevice()) {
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
            if (device != null) { device.close(); device = null; deviceId = null; }
            signIn = login;
        } finally {
            c.disconnect();
        }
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
    private JSONObject readState(String key) throws IOException, JSONException {
        try (Cursor c = getReadableDatabase().rawQuery(
                 "SELECT value FROM state WHERE id=?", new String[] {key})) {
            return c.moveToFirst() ? new JSONObject(unpack(c.getBlob(0))) : new JSONObject();
        }
    }
    private static final String[] PROGRESS_FIELDS = {"pendingCheck","result","pins","rating","nextShuffle"};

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
    private void writeState(String id, JSONObject value) throws IOException {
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
    private HttpURLConnection connect(String route, String method, JSONObject body, String expectedAccount, StudySignIn login) throws IOException {
        if (!requireAccount)
            return connection(route, method, body, null, null);
        if (login == null || !login.active())
            throw new IOException("Sign in to sync with bunnygeo.");
        if (expectedAccount != null && !expectedAccount.isEmpty() && !expectedAccount.equals(login.account))
            throw new IOException("These saved reviews belong to another account.");
        return connection(route, method, body, login.token(), login.account);
    }
    private HttpURLConnection connection(
        String route, String method, JSONObject body, String token, String account) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(apiUrl + route).openConnection();
        if (token != null)
            c.setRequestProperty("Authorization", "Bearer " + token);
        if (account != null)
            c.setRequestProperty("X-Bunny-Geo-Account", account);
        c.setRequestProperty("Accept", "application/json");
        c.setConnectTimeout(requireAccount ? 15000 : 3500);
        c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(false);
        if (body != null) {
            c.setRequestMethod(method);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
        }
        return c;
    }
    // The server answers every error with whether sending the same request again can
    // succeed. An answer without that field, such as a gateway's page, is judged by status.
    static boolean requestFault(int status) {
        return status == 400 || status == 404 || status == 405 || status == 413 || status == 415;
    }
    static final class ServerError extends IOException {
        final int status;
        final boolean retry;
        ServerError(int status, String message, boolean retry) {
            super(message);
            this.status = status;
            this.retry = retry;
        }
    }
    private static JSONObject errorReply(String text) {
        try {
            return new JSONObject(text);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }
    JSONObject api(String route, JSONObject body) throws IOException, JSONException {
        return request(route, body == null ? "GET" : "POST", body);
    }
    JSONObject request(String route, String method, JSONObject body) throws IOException, JSONException {
        return request(route,method,body,null);
    }
    JSONObject request(String route, String method, JSONObject body, String expectedAccount) throws IOException, JSONException {
        if (onDevice()) {
            if (expectedAccount != null) throw new IOException("Link an invited account to sync.");
            JSONObject reply = device.request(route, method, body);
            if (!"GET".equals(method)) progressChanged = true;
            return reply;
        }
        StudySignIn login = signIn;
        HttpURLConnection c = connect(route, method, body, expectedAccount, login);
        try {
            int status = c.getResponseCode();
            if (status != 200) {
                InputStream error = c.getErrorStream();
                JSONObject reply = errorReply(error == null ? "" : read(error));
                // Only the sign-in gate, or the server refusing the identity itself, ends the
                // sign-in. Any other refusal keeps it.
                if (requireAccount && (status == 401 || status == 403)
                        && (c.getHeaderField("X-Goog-IAP-Generated-Response") != null
                            || "rejected".equals(reply.optString("signIn")))) {
                    login.close();
                    throw new IOException("Sign in again with your invited account.");
                }
                throw new ServerError(status, reply.optString("error", "Request failed"), reply.has("retry")
                    ? reply.optBoolean("retry") : !requestFault(status));
            }
            String account = c.getHeaderField("X-Bunny-Geo-Account");
            String response = read(c.getInputStream());
            if (requireAccount && (login != signIn || !login.active() || !login.account.equals(account)))
                throw new IOException("The signed-in account does not match these saved reviews.");
            if (response.startsWith("[")) return new JSONObject().put("items", new JSONArray(response));
            JSONObject json = new JSONObject(response);
            if (expectedAccount != null)
                json.put("authenticatedAccount", requireAccount ? account : "local");
            return json;
        } finally {
            c.disconnect();
        }
    }
    private int uploadDeviceProfiles(String scope) throws Exception {
        int conflicts = 0;
        try (Cursor profiles = getReadableDatabase().rawQuery(
                "SELECT id,cursor FROM device_profiles WHERE account=? AND finished=0 ORDER BY rowid", new String[]{scope})) {
            while (profiles.moveToNext()) {
                String profile = profiles.getString(0);
                long cursor = profiles.getLong(1);
                String account = scope.substring(scope.lastIndexOf('#') + 1);
                try (DeviceStudy journal = new DeviceStudy(appContext, profile)) {
                    if (cursor == 0) {
                        JSONObject info = journal.request("device/profile", "GET", null).put("profile", profile);
                        JSONObject reply = request("study/device/link", "POST", info, account);
                        if (!profile.equals(reply.getString("profile"))) throw new IOException("Unexpected profile acknowledgement.");
                    }
                    while (true) {
                        JSONObject page = journal.request("device/reviews", "GET", new JSONObject().put("cursor",cursor));
                        JSONArray events = page.getJSONArray("events");
                        if (events.length() == 0) {
                            getWritableDatabase().execSQL("UPDATE device_profiles SET finished=1 WHERE id=? AND account=?",
                                new Object[]{profile,scope});
                            break;
                        }
                        int n = uploadDeviceBatch(profile, account, events);
                        long next = page.getLong("cursor");
                        if (next <= cursor) throw new IOException("Invalid device review cursor.");
                        getWritableDatabase().execSQL("UPDATE device_profiles SET cursor=max(cursor,?) WHERE id=? AND account=?",
                            new Object[]{next,profile,scope});
                        cursor = next;
                        conflicts += n;
                    }
                }
            }
        }
        return conflicts;
    }
    int uploadDeviceBatch(String profile, String account, JSONArray events) throws Exception {
        JSONObject reply = request("study/device/reviews","POST",new JSONObject().put("profile",profile).put("events",events),account);
        JSONArray receipts = reply.getJSONArray("receipts");
        if (!profile.equals(reply.getString("profile")) || receipts.length() != events.length())
            throw new IOException("Incomplete device review acknowledgement.");
        int conflicts = 0;
        for (int i=0; i<events.length(); i++) {
            JSONObject receipt = receipts.getJSONObject(i), event = events.getJSONObject(i);
            String status = receipt.getString("status");
            if (!event.getString("id").equals(receipt.getString("id")) ||
                !("applied".equals(status) || "conflict".equals(status) || "rejected".equals(status)))
                throw new IOException("Unexpected device review acknowledgement.");
            if ("conflict".equals(status)) conflicts++;
            if ("rejected".equals(status)) setAside("set-aside/" + profile + "/" + event.getString("id"), event, receipt);
        }
        return conflicts;
    }
    // The server can never accept this review. Keep it on the phone, apart from the
    // upload queue, so the reviews after it still upload.
    void setAside(String key, JSONObject event, JSONObject receipt) throws IOException, JSONException {
        writeState(key, new JSONObject().put("event", event).put("error", receipt.optString("error")));
    }
    int syncOffline(String scope) throws Exception {
        if (scope == null || !scope.equals(scope()))
            throw new IOException("Sign in to the account that saved these reviews.");
        int conflicts = uploadDeviceProfiles(scope);
        for (OfflineStudy.Pending row; (row = offline.firstPending(scope)) != null;) {
            JSONObject receipt;
            try {
                receipt = request("study/offline/review", "POST", row.event(), row.account());
            } catch (ServerError e) {
                if (e.retry) throw e;
                receipt = new JSONObject().put("status", "rejected").put("error", e.getMessage())
                    .put("authenticatedAccount", row.account());
            }
            offline.acknowledge(scope, row, receipt);
            if ("conflict".equals(receipt.getString("status")))
                conflicts++;
        }
        return conflicts;
    }

    int exchange(String scope, String shuffle, boolean refill) throws Exception {
        if (scope == null || !scope.equals(scope()) || onDevice())
            throw new IOException("Sign in to the account that saved these reviews.");
        int conflicts = uploadDeviceProfiles(scope);
        String account = requireAccount ? signIn.account : "local";
        OfflineStudy.Batch batch;
        do {
            batch = offline.batch(scope, System.currentTimeMillis());
            int limit = refill ? 8 : 0;
            if (!refill && batch.events().length() == 0) break;
            JSONObject reply = request("study/offline/exchange","POST",new JSONObject()
                .put("events",batch.events()).put("held",batch.held()).put("limit",limit).put("shuffle",shuffle),account);
            conflicts += offline.accept(scope,account,batch,reply,System.currentTimeMillis());
        } while (batch.events().length() == 8 && offline.firstPending(scope) != null);
        return conflicts;
    }

    private static void copy(JsonReader in, JsonWriter out) throws IOException {
        switch (in.peek()) {
            case BEGIN_ARRAY:
                in.beginArray();
                out.beginArray();
                while (in.hasNext()) copy(in, out);
                in.endArray();
                out.endArray();
                break;
            case BEGIN_OBJECT:
                in.beginObject();
                out.beginObject();
                while (in.hasNext()) {
                    out.name(in.nextName());
                    copy(in, out);
                }
                in.endObject();
                out.endObject();
                break;
            case NUMBER:
                out.value(in.nextDouble());
                break;
            case STRING:
                out.value(in.nextString());
                break;
            case NULL:
                in.nextNull();
                out.nullValue();
                break;
            default:
                throw new IOException("Unexpected geometry value");
        }
    }
    private static String json(JsonReader in) throws IOException {
        StringWriter text = new StringWriter();
        try (JsonWriter writer = new JsonWriter(text)) {
            copy(in, writer);
        }
        return text.toString();
    }
    // Geometry downloads stream into a separate database. A slow connection must never
    // hold the writer lock needed to save a review. Read the old cache until the first refresh commits.
    private SQLiteOpenHelper placeCache;
    private SQLiteDatabase placeCache() {
        if (placeCache == null) {
            placeCache = new SQLiteOpenHelper(appContext,"atlas-cache.db",null,1) {
                public void onCreate(SQLiteDatabase db) {
                    db.execSQL("CREATE TABLE places (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, center TEXT, geometry BLOB)");
                    db.execSQL("CREATE INDEX names ON places(name COLLATE NOCASE)");
                }
                public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {}
            };
            placeCache.setWriteAheadLoggingEnabled(true);
        }
        return placeCache.getWritableDatabase();
    }
    private SQLiteDatabase cachedPlaces() {
        SQLiteDatabase cache = placeCache();
        try (Cursor c = cache.rawQuery("SELECT 1 FROM places LIMIT 1",null)) {
            return c.moveToFirst() ? cache : getReadableDatabase();
        }
    }
    int syncPlaces() throws IOException {
        StudySignIn login = signIn;
        HttpURLConnection c = connect("places?geometry=true", "GET", null, null, login);
        try (JsonReader in =
                 new JsonReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            if (requireAccount
                && (login != signIn || !login.active() || !login.account.equals(c.getHeaderField("X-Bunny-Geo-Account"))))
                throw new IOException("The signed-in account changed.");
            SQLiteDatabase db = placeCache();
            db.beginTransactionNonExclusive();
            int count = 0;
            try {
                db.delete("places", null, null);
                in.beginArray();
                while (in.hasNext()) {
                    ContentValues row = new ContentValues();
                    in.beginObject();
                    while (in.hasNext()) {
                        String key = in.nextName();
                        switch (key) {
                            case "id":
                            case "name":
                            case "kind":
                                row.put(key, in.nextString());
                                break;
                            case "center":
                                if (in.peek() == android.util.JsonToken.NULL) in.nextNull();
                                else row.put(key, json(in));
                                break;
                            case "geometry":
                                if (in.peek() == android.util.JsonToken.NULL) in.nextNull();
                                else row.put(key, pack(json(in)));
                                break;
                            default:
                                in.skipValue();
                        }
                    }
                    in.endObject();
                    if (row.containsKey("center") && row.containsKey("geometry")) {
                        db.insertOrThrow("places", null, row);
                        count++;
                    }
                }
                in.endArray();
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
            return count;
        } finally {
            c.disconnect();
        }
    }
    record PlaceName(String id, String name, String kind, String searchName) {
        @Override public String toString() { return name; }
    }

    java.util.List<PlaceName> placeNames() {
        if (onDevice()) return device.names();
        var names = new java.util.ArrayList<PlaceName>();
        try (Cursor c = cachedPlaces().rawQuery(
                "SELECT id,name,kind FROM places ORDER BY name COLLATE NOCASE", null)) {
            while (c.moveToNext()) {
                String name = c.getString(1);
                names.add(new PlaceName(c.getString(0), name, c.getString(2),
                    name.toLowerCase(java.util.Locale.ROOT)));
            }
        }
        return names;
    }
    JSONObject place(String id) throws JSONException, IOException {
        if (onDevice()) return device.request("places/"+id, "GET", null);
        try (Cursor c = cachedPlaces().rawQuery(
                 "SELECT name,center,geometry FROM places WHERE id=?", new String[] {id})) {
            if (!c.moveToFirst())
                throw new IOException("Place no longer available");
            return new JSONObject()
                .put("name", c.getString(0))
                .put("center", new JSONArray(c.getString(1)))
                .put("geometry", new JSONObject(unpack(c.getBlob(2))));
        }
    }
}
