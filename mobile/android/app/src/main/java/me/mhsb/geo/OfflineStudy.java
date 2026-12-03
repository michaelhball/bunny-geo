package me.mhsb.geo;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Downloaded prompts and their completed events share one transactional lifecycle. */
final class OfflineStudy {
    record Snapshot(JSONObject active, int available, int pending) {
        static Snapshot empty() { return new Snapshot(new JSONObject(), 0, 0); }
    }
    record Pending(String token, String account, JSONObject event) {}
    private final PhoneStore store;

    OfflineStudy(PhoneStore store) { this.store = store; }

    static void create(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE offline_cards(scope TEXT NOT NULL, token TEXT NOT NULL, "
            + "account TEXT NOT NULL, expires INTEGER NOT NULL, phase TEXT NOT NULL, data BLOB NOT NULL, "
            + "PRIMARY KEY(scope,token))");
    }
    private static SimpleDateFormat utc() {
        var format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        format.setLenient(false);
        return format;
    }
    static String time(long millis) { return utc().format(new Date(millis)); }

    Snapshot read(String scope, long now) throws IOException, JSONException {
        if (scope == null) return Snapshot.empty();
        JSONObject active = new JSONObject();
        int remaining = 0, pending = 0;
        try (Cursor c = store.getReadableDatabase().rawQuery(
                "SELECT phase,expires,CASE WHEN phase='active' THEN data END FROM offline_cards WHERE scope=?",
                new String[]{scope})) {
            while (c.moveToNext()) {
                switch (c.getString(0)) {
                    case "active": active = new JSONObject(PhoneStore.unpack(c.getBlob(2))); break;
                    case "ready": if (c.getLong(1) > now) remaining++; break;
                    case "queued": pending++; break;
                    default: throw new IOException("Unknown offline review state.");
                }
            }
        }
        return new Snapshot(active, remaining, pending);
    }

    void download(String scope, String account, JSONObject pack, long now) throws Exception {
        JSONArray questions = pack.getJSONArray("questions");
        long expiry = utc().parse(pack.getString("nextDayAt")).getTime();
        SQLiteDatabase db = store.getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            db.delete("offline_cards", "scope=? AND phase='ready' AND expires<=?", new String[]{scope,Long.toString(now)});
            Snapshot existing = read(scope, now);
            if (existing.available()>0 || existing.active().has("card") || existing.pending()>0)
                throw new IOException("Finish and sync the saved cards before downloading more.");
            if (expiry <= now) throw new IOException("The study day changed. Download again.");
            for (int i=0; i<questions.length(); i++) {
                JSONObject q = questions.getJSONObject(i);
                q.getJSONObject("offlinePlace");
                q.getJSONObject("card");
                ContentValues row = new ContentValues();
                row.put("scope",scope); row.put("account",account); row.put("token",q.getString("token"));
                row.put("expires",expiry); row.put("phase","ready"); row.put("data",PhoneStore.pack(q.toString()));
                db.insertOrThrow("offline_cards",null,row);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    void start(String scope, long now) throws IOException, JSONException {
        SQLiteDatabase db = store.getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            if (!read(scope,now).active().has("card")) promote(db,scope,now);
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
    private void promote(SQLiteDatabase db, String scope, long now) throws IOException, JSONException {
        try (Cursor c = db.rawQuery("SELECT token,data FROM offline_cards WHERE scope=? AND phase='ready' "
                + "AND expires>? ORDER BY rowid LIMIT 1", new String[]{scope,Long.toString(now)})) {
            if (!c.moveToFirst()) return;
            JSONObject q = new JSONObject(PhoneStore.unpack(c.getBlob(1))).put("receivedAt",now);
            change(db,scope,c.getString(0),"ready","active",q);
        }
    }
    private void change(SQLiteDatabase db, String scope, String token, String from, String to, JSONObject data)
            throws IOException {
        ContentValues row = new ContentValues();
        row.put("phase",to); row.put("data",PhoneStore.pack(data.toString()));
        if (db.update("offline_cards",row,"scope=? AND token=? AND phase=?",new String[]{scope,token,from})!=1)
            throw new IOException("This offline card was already updated.");
    }
    void check(String scope, JSONObject card, JSONObject request, JSONArray pins) throws IOException, JSONException {
        JSONObject next = new JSONObject(card.toString());
        JSONObject answer = request.getJSONObject("answer");
        String prefix = answer.has("text") ? "Your answer was " + answer.getString("text") + ". " : "";
        next.put("result",new JSONObject().put("selfGrade",true).put("place",card.getJSONObject("offlinePlace"))
            .put("message",prefix + "Rate your recall. Your answer will be checked when you sync."));
        next.put("pendingCheck",request).put("pins",pins);
        change(store.getWritableDatabase(),scope,card.getString("token"),"active","active",next);
    }
    void pause(String scope, JSONObject card) throws IOException, JSONException {
        JSONObject q = new JSONObject(card.toString());
        q.remove("receivedAt");
        change(store.getWritableDatabase(),scope,card.getString("token"),"active","ready",q);
    }
    void rate(String scope, JSONObject card, int rating, long now) throws JSONException, IOException {
        String token = card.getString("token");
        JSONObject check = card.getJSONObject("pendingCheck");
        JSONObject event = new JSONObject().put("token",token).put("rating",rating)
            .put("answer",check.getJSONObject("answer")).put("elapsedMs",check.getLong("elapsedMs"))
            .put("startedAt",time(card.getLong("receivedAt"))).put("reviewedAt",time(now));
        SQLiteDatabase db = store.getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            change(db,scope,token,"active","queued",event);
            promote(db,scope,now);
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
    Pending firstPending(String scope) throws IOException, JSONException {
        try (Cursor c = store.getReadableDatabase().rawQuery(
                "SELECT token,account,data FROM offline_cards WHERE scope=? AND phase='queued' ORDER BY rowid LIMIT 1",
                new String[]{scope})) {
            return c.moveToFirst()
                ? new Pending(c.getString(0), c.getString(1), new JSONObject(PhoneStore.unpack(c.getBlob(2)))) : null;
        }
    }
    void acknowledge(String scope, Pending row, JSONObject receipt) throws IOException, JSONException {
        if (!row.account().equals(receipt.optString("authenticatedAccount")))
            throw new IOException("The sync receipt belongs to another account.");
        String status = receipt.getString("status");
        if (!status.equals("applied") && !status.equals("conflict")) throw new IOException("Unexpected offline review receipt.");
        store.getWritableDatabase().delete("offline_cards","scope=? AND token=? AND account=? AND phase='queued'",
            new String[]{scope,row.token(),row.account()});
    }
}
