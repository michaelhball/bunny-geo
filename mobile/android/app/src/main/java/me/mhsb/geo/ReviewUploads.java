package me.mhsb.geo;

import android.database.Cursor;
import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Uploads the reviews saved on the phone to the signed-in account: those of a signed-out
 * collection linked to the account, and the answers and ratings given to downloaded cards.
 */
final class ReviewUploads {
    private final PhoneStore store;

    ReviewUploads(PhoneStore store) {
        this.store = store;
    }

    private int uploadDeviceProfiles(String scope) throws Exception {
        int conflicts = 0;
        try (Cursor profiles = store.getReadableDatabase().rawQuery(
                "SELECT id,cursor FROM device_profiles WHERE account=? AND finished=0 ORDER BY rowid", new String[]{scope})) {
            while (profiles.moveToNext()) {
                String profile = profiles.getString(0);
                long cursor = profiles.getLong(1);
                String account = scope.substring(scope.lastIndexOf('#') + 1);
                try (DeviceStudy journal = new DeviceStudy(store.appContext, profile)) {
                    if (cursor == 0) {
                        JSONObject info = journal.request("device/profile", "GET", null).put("profile", profile);
                        JSONObject reply = store.request("study/device/link", "POST", info, account);
                        if (!profile.equals(reply.getString("profile"))) throw new IOException("Unexpected profile acknowledgement.");
                    }
                    while (true) {
                        JSONObject page = journal.request("device/reviews", "GET", new JSONObject().put("cursor",cursor));
                        JSONArray events = page.getJSONArray("events");
                        if (events.length() == 0) {
                            store.getWritableDatabase().execSQL("UPDATE device_profiles SET finished=1 WHERE id=? AND account=?",
                                new Object[]{profile,scope});
                            break;
                        }
                        int n = uploadDeviceBatch(profile, account, events);
                        long next = page.getLong("cursor");
                        if (next <= cursor) throw new IOException("Invalid device review cursor.");
                        store.getWritableDatabase().execSQL("UPDATE device_profiles SET cursor=max(cursor,?) WHERE id=? AND account=?",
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
        JSONObject reply = store.request("study/device/reviews","POST",new JSONObject().put("profile",profile).put("events",events),account);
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
        store.writeState(key, new JSONObject().put("event", event).put("error", receipt.optString("error")));
    }
    int syncOffline(String scope) throws Exception {
        if (scope == null || !scope.equals(store.scope()))
            throw new IOException("Sign in to the account that saved these reviews.");
        int conflicts = uploadDeviceProfiles(scope);
        for (OfflineStudy.Pending row; (row = store.offline.firstPending(scope)) != null;) {
            JSONObject receipt;
            try {
                receipt = store.request("study/offline/review", "POST", row.event(), row.account());
            } catch (ServerClient.ServerError e) {
                if (e.retry) throw e;
                receipt = new JSONObject().put("status", "rejected").put("error", e.getMessage())
                    .put("authenticatedAccount", row.account());
            }
            store.offline.acknowledge(scope, row, receipt);
            if ("conflict".equals(receipt.getString("status")))
                conflicts++;
        }
        return conflicts;
    }

    int exchange(String scope, String shuffle, boolean refill) throws Exception {
        if (scope == null || !scope.equals(store.scope()) || store.onDevice())
            throw new IOException("Sign in to the account that saved these reviews.");
        int conflicts = uploadDeviceProfiles(scope);
        String account = store.requireAccount ? store.signIn.account : "local";
        OfflineStudy.Batch batch;
        do {
            batch = store.offline.batch(scope, System.currentTimeMillis());
            int limit = refill ? 8 : 0;
            if (!refill && batch.events().length() == 0) break;
            JSONObject reply = store.request("study/offline/exchange","POST",new JSONObject()
                .put("events",batch.events()).put("held",batch.held()).put("limit",limit).put("shuffle",shuffle),account);
            conflicts += store.offline.accept(scope,account,batch,reply,System.currentTimeMillis());
        } while (batch.events().length() == 8 && store.offline.firstPending(scope) != null);
        return conflicts;
    }
}
