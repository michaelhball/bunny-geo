package me.mhsb.geo;

import android.database.Cursor;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the signed-in account's collection on this phone in step with the server. It sends
 * the phone's new ratings and its settings and card changes to the account, and takes the
 * ratings, schedules, settings, paused cards and game rounds that other devices gave it.
 */
final class ReviewUploads {
    private final PhoneStore store;

    ReviewUploads(PhoneStore store) {
        this.store = store;
    }

    /**
     * Sends what waits on this phone and, when pull is set, takes the account's changes.
     * Sends nothing when nothing waits. Returns the number of this phone's ratings for which
     * the server kept the schedule another device had given the card.
     */
    int sync(boolean pull) throws Exception {
        String owner = store.account(), profile = store.accountProfile();
        if (owner == null || profile == null) throw new IOException("Sign in to sync.");
        String account = owner.substring(owner.lastIndexOf('#') + 1);
        int conflicts = sendDownloaded(owner, account);
        sendChanges(account);
        conflicts += uploadDeviceProfiles(owner, account, profile);
        if (pull) pull(profile, account);
        return conflicts;
    }

    /** Whether ratings or changes on this phone still have to reach the account. */
    boolean waiting() throws Exception {
        String owner = store.account(), profile = store.accountProfile();
        if (owner == null || profile == null) return false;
        if (store.hasOutbox() || store.offline.firstPending(owner) != null) return true;
        try (Cursor c = store.getReadableDatabase().rawQuery(
                "SELECT 1 FROM device_profiles WHERE account=? AND finished=0 AND pulled IS NULL LIMIT 1", new String[]{owner})) {
            if (c.moveToFirst()) return true;
        }
        return store.journal().request("device/pending", "GET",
            new JSONObject().put("cursor", store.uploaded(profile))).getInt("count") > 0;
    }

    // Versions up to 0.0.23 studied a signed-in account from downloaded cards and from questions
    // the server issued. Their saved ratings go to the account once, and the rest is dropped.
    private int sendDownloaded(String owner, String account) throws Exception {
        int conflicts = 0;
        for (OfflineStudy.Pending row; (row = store.offline.firstPending(owner)) != null;) {
            JSONObject receipt;
            try {
                receipt = store.server.request("study/offline/review", "POST", row.event(), row.account());
            } catch (ServerClient.ServerError e) {
                if (e.retry) throw e;
                receipt = new JSONObject().put("status", "rejected").put("error", e.getMessage())
                    .put("authenticatedAccount", row.account());
            }
            store.offline.acknowledge(owner, row, receipt);
            if ("conflict".equals(receipt.getString("status"))) conflicts++;
        }
        store.offline.dropUnrated(owner);
        JSONObject question = store.readState(owner + "/session");
        if (question.has("token") && question.has("rating")) {
            try {
                if (question.has("pendingCheck"))
                    store.server.request("study/check", "POST", question.getJSONObject("pendingCheck"), account);
                store.server.request("study/rate", "POST", new JSONObject().put("token", question.getString("token"))
                    .put("rating", question.getInt("rating")), account);
            } catch (ServerClient.ServerError e) {
                if (e.retry) throw e;
            }
        }
        store.deleteState(owner + "/session", owner + "/session/progress", owner + "/stats");
        return conflicts;
    }

    // The account refusing a change ends it: the next pull brings the account's value back.
    private void sendChanges(String account) throws Exception {
        for (PhoneStore.Change change : store.outbox()) {
            try {
                store.server.request(change.route(), "PATCH", new JSONObject(PhoneStore.unpack(change.saved())), account);
            } catch (ServerClient.ServerError e) {
                if (e.retry) throw e;
            }
            store.sent(change);
        }
    }

    // Uploads the profiles linked to the account in the order they were studied: collections
    // studied signed out first, each once, then the account's own collection, every time.
    private int uploadDeviceProfiles(String owner, String account, String current) throws Exception {
        List<String> profiles = new ArrayList<>();
        try (Cursor rows = store.getReadableDatabase().rawQuery(
                "SELECT id FROM device_profiles WHERE account=? AND finished=0 ORDER BY pulled IS NOT NULL, rowid",
                new String[]{owner})) {
            while (rows.moveToNext()) profiles.add(rows.getString(0));
        }
        int conflicts = 0;
        for (String profile : profiles) {
            boolean own = profile.equals(current);
            DeviceStudy opened = own ? null : new DeviceStudy(store.appContext, profile);
            try {
                conflicts += upload(own ? store.journal() : opened, profile, owner, account, own);
            } finally {
                if (opened != null) opened.close();
            }
        }
        return conflicts;
    }
    private int upload(Journal journal, String profile, String owner, String account, boolean own) throws Exception {
        long cursor = store.uploaded(profile);
        if (cursor == 0 && store.readState("linked/" + profile).length() == 0) {
            JSONObject info = journal.request("device/profile", "GET", null).put("profile", profile);
            JSONObject reply = store.server.request("study/device/link", "POST", info, account);
            if (!profile.equals(reply.getString("profile"))) throw new IOException("Unexpected profile acknowledgement.");
            store.writeState("linked/" + profile, new JSONObject().put("account", owner));
        }
        int conflicts = 0;
        while (true) {
            JSONObject page = journal.request("device/reviews", "GET", new JSONObject().put("cursor", cursor));
            JSONArray events = page.getJSONArray("events");
            if (events.length() == 0) {
                if (!own) store.getWritableDatabase().execSQL("UPDATE device_profiles SET finished=1 WHERE id=? AND account=?",
                    new Object[]{profile, owner});
                return conflicts;
            }
            conflicts += uploadDeviceBatch(profile, account, events);
            long next = page.getLong("cursor");
            if (next <= cursor) throw new IOException("Invalid device review cursor.");
            store.getWritableDatabase().execSQL("UPDATE device_profiles SET cursor=max(cursor,?) WHERE id=? AND account=?",
                new Object[]{next, profile, owner});
            cursor = next;
        }
    }
    int uploadDeviceBatch(String profile, String account, JSONArray events) throws Exception {
        JSONObject reply = store.server.request("study/device/reviews","POST",new JSONObject().put("profile",profile).put("events",events),account);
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

    // Takes the account's changes page by page. The phone's game rounds go with each request,
    // so the account has them before it answers.
    private void pull(String profile, String account) throws Exception {
        Journal journal = store.journal();
        long since = store.pulled(profile);
        JSONObject changes;
        do {
            // The game rounds this phone has: the countries, deserts, mountain ranges, and US states games'.
            JSONObject rounds = journal.request("device/profile", "GET", null);
            changes = store.server.request("study/device/changes", "POST", new JSONObject()
                .put("profile", profile).put("since", since).put("games", rounds.getJSONArray("games"))
                .put("desertGame", rounds.optJSONArray("desertGame")).put("rangeGame", rounds.optJSONArray("rangeGame"))
                .put("stateGame", rounds.optJSONArray("stateGame")), account);
            journal.request("device/apply-changes", "POST", new JSONObject().put("changes", changes)
                .put("uploadedThrough", store.uploaded(profile)).put("profileChanges", store.hasOutbox()));
            since = changes.getLong("cursor");
            store.savePulled(profile, since);
        } while (changes.getBoolean("more"));
        store.savePullTime(profile);
        // The account's study day starts at 4am in the zone of the device in use.
        String zone = TimeZone.getDefault().getID();
        if (!zone.equals(changes.getJSONObject("settings").optString("timeZone"))) {
            try { store.server.request("settings", "PATCH", new JSONObject().put("timeZone", zone), account); }
            catch (ServerClient.ServerError e) { if (e.retry) throw e; }
        }
    }
}
