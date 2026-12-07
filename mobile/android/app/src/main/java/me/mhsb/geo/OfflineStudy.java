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
    // The active card and a small lookahead. SQLite remains the source of truth for phase and progress.
    android.util.LruCache<String,JSONObject> prompts = new android.util.LruCache<>(3);

    OfflineStudy(PhoneStore store) { this.store = store; }

    static void create(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE offline_cards(scope TEXT NOT NULL, token TEXT NOT NULL, "
            + "account TEXT NOT NULL, expires INTEGER NOT NULL, phase TEXT NOT NULL, data BLOB NOT NULL, progress BLOB, "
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
                "SELECT phase,expires,token,progress FROM offline_cards WHERE scope=?",
                new String[]{scope})) {
            while (c.moveToNext()) {
                switch (c.getString(0)) {
                    case "active": active = activeQuestion(scope,c); break;
                    case "ready": if (c.getLong(1) > now) remaining++; break;
                    case "queued": pending++; break;
                    case "set-aside": break;
                    default: throw new IOException("Unknown offline review state.");
                }
            }
        }
        return new Snapshot(active, remaining, pending);
    }

    private JSONObject prompt(String scope, String token) throws IOException, JSONException {
        String key = scope + "/" + token;
        JSONObject cached = prompts.get(key);
        if (cached != null) return cached;
        try (Cursor row = store.getReadableDatabase().rawQuery(
                "SELECT data FROM offline_cards WHERE scope=? AND token=? AND phase IN ('ready','active')",new String[]{scope,token})) {
            if (!row.moveToFirst()) return null;
            JSONObject question = new JSONObject(PhoneStore.unpack(row.getBlob(0)));
            return cachePrompt(key,question);
        }
    }

    private JSONObject cachePrompt(String key, JSONObject question) throws JSONException {
        JSONObject card = question.getJSONObject("card");
        if (card.optBoolean("useAnswerGeometry")) card.put("geometry",question.getJSONObject("offlinePlace").get("geometry"));
        prompts.put(key,question);
        return question;
    }

    JSONObject warmNext(String scope, long now) throws IOException, JSONException {
        try (Cursor c = store.getReadableDatabase().rawQuery("SELECT token FROM offline_cards WHERE scope=? AND phase='ready' " +
                "AND expires>? ORDER BY rowid LIMIT 1", new String[]{scope,Long.toString(now)})) {
            return c.moveToFirst() ? prompt(scope,c.getString(0)) : null;
        }
    }

    private JSONObject activeQuestion(String scope, Cursor row) throws IOException, JSONException {
        JSONObject base = prompt(scope,row.getString(2));
        if (base == null) return new JSONObject();
        JSONObject question = new JSONObject();
        for (var keys = base.keys(); keys.hasNext();) {
            String key = keys.next();
            question.put(key,base.get(key));
        }
        if (!row.isNull(3)) {
            JSONObject progress = new JSONObject(PhoneStore.unpack(row.getBlob(3)));
            for (var keys = progress.keys(); keys.hasNext();) {
                String key = keys.next();
                question.put(key,progress.get(key));
            }
        }
        JSONObject place = question.getJSONObject("offlinePlace");
        JSONObject result = question.optJSONObject("result");
        if (result != null) {
            result.put("place",place);
            JSONObject feedback = question.optJSONObject("feedback");
            if (feedback != null) {
                for (var keys = feedback.keys(); keys.hasNext();) {
                    String key = keys.next();
                    if (!key.equals("placeFact") || result.optBoolean("correct")) result.put(key,feedback.get(key));
                }
            }
        }
        return question;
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

    record Batch(JSONArray events, JSONArray held) {}
    Batch batch(String scope, long now) throws IOException, JSONException {
        JSONArray events = new JSONArray(), held = new JSONArray();
        try (Cursor rows = store.getReadableDatabase().rawQuery(
                "SELECT token,phase,CASE WHEN phase='queued' THEN data END FROM offline_cards " +
                "WHERE scope=? AND (phase IN ('queued','active') OR (phase='ready' AND expires>?)) ORDER BY rowid",
                new String[]{scope, Long.toString(now)})) {
            while (rows.moveToNext()) {
                if ("queued".equals(rows.getString(1)) && events.length() < 8)
                    events.put(new JSONObject(PhoneStore.unpack(rows.getBlob(2))));
                else held.put(rows.getString(0));
            }
        }
        return new Batch(events, held);
    }

    int accept(String scope, String account, Batch sent, JSONObject reply, long now) throws Exception {
        JSONArray receipts = reply.getJSONArray("receipts"), questions = reply.getJSONArray("questions");
        if (!account.equals(reply.getString("authenticatedAccount")) || receipts.length() != sent.events().length())
            throw new IOException("Incomplete review batch acknowledgement.");
        long expiry = utc().parse(reply.getString("nextDayAt")).getTime();
        // Compress downloaded geometry before taking the writer lock used for ratings.
        var cards = new java.util.ArrayList<ContentValues>();
        for (int i=0; expiry > now && i<questions.length(); i++) {
            JSONObject q = questions.getJSONObject(i);
            q.getJSONObject("offlinePlace"); q.getJSONObject("feedback"); q.getJSONObject("card");
            ContentValues row = new ContentValues();
            row.put("scope",scope); row.put("account",account); row.put("token",q.getString("token"));
            row.put("expires",expiry); row.put("phase","ready"); row.put("data",PhoneStore.pack(q.toString()));
            cards.add(row);
        }
        int conflicts = 0;
        SQLiteDatabase db = store.getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            for (int i=0; i<receipts.length(); i++) {
                JSONObject receipt = receipts.getJSONObject(i), event = sent.events().getJSONObject(i);
                if (!event.getString("token").equals(receipt.getString("token")))
                    throw new IOException("Unexpected review batch acknowledgement.");
                acknowledge(scope, new Pending(event.getString("token"),account,event),
                    receipt.put("authenticatedAccount",account));
                if ("conflict".equals(receipt.getString("status"))) conflicts++;
            }
            db.delete("offline_cards","scope=? AND phase='ready' AND expires<=?",new String[]{scope,Long.toString(now)});
            JSONArray invalid = reply.getJSONArray("invalid");
            for (int i=0; i<invalid.length(); i++)
                db.delete("offline_cards","scope=? AND phase='ready' AND token=?",new String[]{scope,invalid.getString(i)});
            for (ContentValues row : cards) db.insertOrThrow("offline_cards",null,row);
            store.save("stats",reply.getJSONObject("stats"));
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        // The network worker has already decoded these prompts. Reuse its first two on the study thread.
        for (int i = Math.min(questions.length(),2) - 1; i >= 0; i--) {
            JSONObject q = questions.getJSONObject(i);
            cachePrompt(scope + "/" + q.getString("token"),q);
        }
        return conflicts;
    }

    void discardReady(String scope) {
        store.getWritableDatabase().delete("offline_cards","scope=? AND phase='ready'",new String[]{scope});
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
        try (Cursor c = db.rawQuery("SELECT token,progress FROM offline_cards WHERE scope=? AND phase='ready' " +
                "AND expires>? ORDER BY rowid LIMIT 1", new String[]{scope,Long.toString(now)})) {
            if (!c.moveToFirst()) return;
            JSONObject progress = c.isNull(1) ? new JSONObject() : new JSONObject(PhoneStore.unpack(c.getBlob(1)));
            if (!progress.has("pendingCheck")) progress.put("receivedAt",now);
            change(db,scope,c.getString(0),"ready","active","progress",progress);
        }
    }
    private void change(SQLiteDatabase db, String scope, String token, String from, String to, String column, JSONObject value)
            throws IOException {
        ContentValues row = new ContentValues();
        row.put("phase",to); row.put(column,PhoneStore.pack(value.toString()));
        if ("queued".equals(to)) row.putNull("progress");
        if (db.update("offline_cards",row,"scope=? AND token=? AND phase=?",new String[]{scope,token,from})!=1)
            throw new IOException("This offline card was already updated.");
    }
    void check(String scope, JSONObject card, JSONObject request, JSONArray pins) throws IOException, JSONException {
        JSONObject answer = request.getJSONObject("answer");
        JSONObject result;
        if (card.has("feedback")) result = store.gradeDownloaded(card,answer);
        else {
            String prefix = answer.has("text") ? "Your answer was " + answer.getString("text") + ". " : "";
            result = new JSONObject().put("selfGrade",true)
                .put("message",prefix + "Rate your recall. Your answer will be checked when you sync.");
        }
        JSONObject progress = new JSONObject().put("receivedAt",card.getLong("receivedAt"))
            .put("result",result).put("pendingCheck",request).put("pins",pins);
        change(store.getWritableDatabase(),scope,card.getString("token"),"active","active","progress",progress);
    }
    void pause(String scope, JSONObject card) throws IOException {
        ContentValues row = new ContentValues();
        row.put("phase","ready");
        store.getWritableDatabase().update("offline_cards",row,"scope=? AND token=? AND phase='active'",
            new String[]{scope,card.optString("token")});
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
            change(db,scope,token,"active","queued","data",event);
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
        if (status.equals("rejected")) {
            // The server can never accept this review. Keep it, out of the upload queue.
            ContentValues kept = new ContentValues();
            kept.put("phase", "set-aside");
            kept.put("progress", PhoneStore.pack(new JSONObject().put("error", receipt.optString("error")).toString()));
            store.getWritableDatabase().update("offline_cards", kept, "scope=? AND token=? AND account=? AND phase='queued'",
                new String[]{scope,row.token(),row.account()});
            return;
        }
        if (!status.equals("applied") && !status.equals("conflict")) throw new IOException("Unexpected offline review receipt.");
        store.getWritableDatabase().delete("offline_cards","scope=? AND token=? AND account=? AND phase='queued'",
            new String[]{scope,row.token(),row.account()});
    }
}
