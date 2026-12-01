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
    volatile String googleIdToken;
    final SavedSignIn credentials;
    final OfflineStudy offline = new OfflineStudy(this);
    static boolean hosted() { return BuildConfig.API_URL.startsWith("https://"); }

    boolean hasFreshCredential() {
        String token = googleIdToken;
        if (token == null) return false;
        // Only a refresh hint. Cloud Run validates the token on each request.
        try {
            String claims = token.split("\\.")[1];
            byte[] json = android.util.Base64.decode(claims, android.util.Base64.URL_SAFE);
            return new JSONObject(new String(json, StandardCharsets.UTF_8)).getLong("exp")
                > System.currentTimeMillis() / 1000 + 60;
        } catch (JSONException | IllegalArgumentException | IndexOutOfBoundsException invalid) {
            return false;
        }
    }

    PhoneStore(Context context) {
        super(context, "bunny-geo.db", null, 2);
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
    }
    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) OfflineStudy.create(db);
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
        if (!hosted()) return BuildConfig.API_URL + "#local";
        String token = googleIdToken;
        if (token == null) return null;
        // The subject only partitions the local cache. The server verifies the
        // credential and confirms the account on every hosted offline request.
        try {
            byte[] data = android.util.Base64.decode(token.split("\\.")[1], android.util.Base64.URL_SAFE);
            String subject = new JSONObject(new String(data, StandardCharsets.UTF_8)).getString("sub");
            return subject.matches("[0-9]{1,32}") ? BuildConfig.API_URL + "#" + subject : null;
        } catch (JSONException | IllegalArgumentException | IndexOutOfBoundsException invalid) {
            return null;
        }
    }
    private String stateKey(String id) {
        if (!hosted() || !(id.equals("stats") || id.equals("session"))) return id;
        String scope = scope();
        return scope == null ? null : scope + "/" + id;
    }
    boolean hasLegacyState() {
        if (!hosted()) return false;
        try (Cursor c = getReadableDatabase().rawQuery("SELECT 1 FROM state WHERE id IN ('stats','session') LIMIT 1", null)) {
            return c.moveToFirst();
        }
    }
    void recoverOwnerState() throws IOException, JSONException {
        if (!hasLegacyState()) return;
        // The v1 app only supported the owner. Establish that account with the
        // service before showing or replaying a previous installation's data.
        request("stats","GET",null,"owner");
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            for (String id : new String[]{"session","stats"}) {
                db.execSQL("UPDATE OR IGNORE state SET id=? WHERE id=?",new Object[]{stateKey(id),id});
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
    JSONObject state(String id) throws IOException, JSONException {
        String key = stateKey(id);
        if (key == null) return new JSONObject();
        try (Cursor c = getReadableDatabase().rawQuery(
                 "SELECT value FROM state WHERE id=?", new String[] {key})) {
            return c.moveToFirst() ? new JSONObject(unpack(c.getBlob(0))) : new JSONObject();
        }
    }
    void save(String key, JSONObject value) throws IOException {
        ContentValues row = new ContentValues();
        String id = stateKey(key);
        if (id == null) throw new IOException("Sign in before saving a review.");
        row.put("id", id);
        row.put("value", pack(value.toString()));
        getWritableDatabase().replaceOrThrow("state", null, row);
    }
    void clearSession() {
        String key = stateKey("session");
        if (key != null) getWritableDatabase().delete("state","id=?", new String[]{key});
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
    private HttpURLConnection connect(String route, String method, JSONObject body, String expectedAccount) throws IOException {
        HttpURLConnection c =
            (HttpURLConnection) new URL(BuildConfig.API_URL + route).openConnection();
        if (hosted()) {
            String token = googleIdToken;
            if (token == null) throw new IOException("Sign in to sync with the private server.");
            c.setRequestProperty("Authorization", "Bearer " + token);
            if (expectedAccount != null && !expectedAccount.isEmpty())
                c.setRequestProperty("X-Bunny-Geo-Account",expectedAccount);
        }
        c.setConnectTimeout(hosted() ? 15000 : 3500);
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
    JSONObject api(String route, JSONObject body) throws IOException, JSONException {
        return request(route, body == null ? "GET" : "POST", body);
    }
    JSONObject request(String route, String method, JSONObject body) throws IOException, JSONException {
        return request(route,method,body,null);
    }
    JSONObject request(String route, String method, JSONObject body, String expectedAccount) throws IOException, JSONException {
        HttpURLConnection c = connect(route, method, body, expectedAccount);
        try {
            int status = c.getResponseCode();
            if (hosted() && (status == 401 || status == 403)) {
                String rejected = googleIdToken;
                googleIdToken = null;
                if (rejected != null && rejected.equals(credentials.restore())) credentials.clear();
                throw new IOException("Sign in with the Google account allowed to use bunny geo.");
            }
            if (status != 200) {
                InputStream error = c.getErrorStream();
                String message = error == null
                    ? "Request failed"
                    : new JSONObject(read(error)).optString("error", "Request failed");
                throw new IOException(message);
            }
            String account = c.getHeaderField("X-Bunny-Geo-Account");
            if (expectedAccount != null && hosted() && (account == null || account.isEmpty()
                    || (!expectedAccount.isEmpty() && !expectedAccount.equals(account))))
                throw new IOException("The signed-in account does not match these saved reviews.");
            String response = read(c.getInputStream());
            if (response.startsWith("[")) return new JSONObject().put("items", new JSONArray(response));
            JSONObject json = new JSONObject(response);
            if (expectedAccount != null) json.put("authenticatedAccount",hosted() ? account : "local");
            return json;
        } finally {
            c.disconnect();
        }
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
    int syncPlaces() throws IOException {
        HttpURLConnection c = connect("places?geometry=true", "GET", null, null);
        try (JsonReader in =
                 new JsonReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            SQLiteDatabase db = getWritableDatabase();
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
        var names = new java.util.ArrayList<PlaceName>();
        try (Cursor c = getReadableDatabase().rawQuery(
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
        try (Cursor c = getReadableDatabase().rawQuery(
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
