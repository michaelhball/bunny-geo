package me.mhsb.geo;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The cards that versions up to 0.0.23 downloaded to study a signed-in account offline. Their
 * rated cards ("queued") still have to reach the account once. Cards the server can never
 * accept stay as "set-aside", and the unrated cards are dropped.
 */
final class OfflineStudy {
    record Pending(String token, String account, JSONObject event) {}
    private final PhoneStore store;

    OfflineStudy(PhoneStore store) { this.store = store; }

    static void create(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE offline_cards(scope TEXT NOT NULL, token TEXT NOT NULL, "
            + "account TEXT NOT NULL, expires INTEGER NOT NULL, phase TEXT NOT NULL, data BLOB NOT NULL, progress BLOB, "
            + "PRIMARY KEY(scope,token))");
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
    /** Drops the downloaded cards that were never rated. */
    void dropUnrated(String scope) {
        store.getWritableDatabase().delete("offline_cards", "scope=? AND phase IN ('ready','active')", new String[]{scope});
    }
}
