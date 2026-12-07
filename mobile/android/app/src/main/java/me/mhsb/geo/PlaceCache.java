package me.mhsb.geo;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.JsonReader;
import android.util.JsonWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The places a signed-in phone downloads from the server, with their shapes, for the browse tab. */
final class PlaceCache {
    private final PhoneStore store;
    // Geometry downloads stream into a separate database. A slow connection must never
    // hold the writer lock needed to save a review. Read the old cache until the first refresh commits.
    private SQLiteOpenHelper placeCache;

    PlaceCache(PhoneStore store) {
        this.store = store;
    }

    record PlaceName(String id, String name, String kind, String searchName) {
        @Override public String toString() { return name; }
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
    private SQLiteDatabase placeCache() {
        if (placeCache == null) {
            placeCache = new SQLiteOpenHelper(store.appContext,"atlas-cache.db",null,1) {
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
            return c.moveToFirst() ? cache : store.getReadableDatabase();
        }
    }
    int sync() throws IOException {
        StudySignIn login = store.signIn;
        HttpURLConnection c = store.server.connect("places?geometry=true", "GET", null, null, login);
        try (JsonReader in =
                 new JsonReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            if (store.requireAccount
                && (login != store.signIn || !login.active() || !login.account.equals(c.getHeaderField("X-Bunny-Geo-Account"))))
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
                                else row.put(key, PhoneStore.pack(json(in)));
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

    java.util.List<PlaceName> names() {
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
        try (Cursor c = cachedPlaces().rawQuery(
                 "SELECT name,center,geometry FROM places WHERE id=?", new String[] {id})) {
            if (!c.moveToFirst())
                throw new IOException("Place no longer available");
            return new JSONObject()
                .put("name", c.getString(0))
                .put("center", new JSONArray(c.getString(1)))
                .put("geometry", new JSONObject(PhoneStore.unpack(c.getBlob(2))));
        }
    }
    void close() {
        if (placeCache != null) placeCache.close();
    }
}
