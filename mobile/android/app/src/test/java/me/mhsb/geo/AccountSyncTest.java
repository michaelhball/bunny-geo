package me.mhsb.geo;

import android.content.Context;
import android.database.Cursor;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.util.ReflectionHelpers;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, manifest = Config.NONE)
public class AccountSyncTest {
    private static final String A = "owner", B = "b".repeat(64), PROFILE = "11111111-1111-4111-8111-111111111111";
    private Context context;
    private MockWebServer server;
    private PhoneStore phone;
    private String api;
    private TimeZone zone;
    record Call(String method, String path, String account, JSONObject body) {}
    private final List<Call> calls = new CopyOnWriteArrayList<>();
    // Replies by route. A route without one acknowledges the request as applied.
    private final Map<String, Function<JSONObject, MockResponse>> replies = new ConcurrentHashMap<>();

    @Before
    public void open() throws Exception {
        JdkPatch.allow();
        context = RuntimeEnvironment.getApplication();
        context.deleteDatabase("bunny-geo.db");
        zone = TimeZone.getDefault();
        // The account's zone in the device-changes sample, so a pull reports no other zone.
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"));
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String bearer = request.getHeader("Authorization");
                String actual = "Bearer first".equals(bearer) ? A : "Bearer second".equals(bearer) ? B : "";
                String path = request.getPath().substring("/api/".length()), text = request.getBody().readUtf8();
                JSONObject body;
                try { body = text.isEmpty() ? new JSONObject() : new JSONObject(text); }
                catch (JSONException e) { throw new AssertionError(e); }
                calls.add(new Call(request.getMethod(), path, request.getHeader("X-Bunny-Geo-Account"), body));
                if (actual.isEmpty() || !actual.equals(request.getHeader("X-Bunny-Geo-Account")))
                    return new MockResponse().setResponseCode(409).setHeader("X-Bunny-Geo-Account", actual);
                var reply = replies.get(path);
                return reply != null ? reply.apply(body)
                    : new MockResponse().setHeader("X-Bunny-Geo-Account", actual).setBody("{\"status\":\"applied\"}");
            }
        });
        server.start();
        api = server.url("/api/").toString();
        phone = new PhoneStore(context, api, true);
    }
    @After
    public void close() throws IOException {
        phone.close();
        server.shutdown();
        context.deleteDatabase("bunny-geo.db");
        TimeZone.setDefault(zone);
    }
    private void login(String account, String token) throws Exception {
        phone.signIn = new StudySignIn(new StudySignIn.Configuration("test", "tenant"),
            new StudySignIn.Tokens("uid-" + token, token, "refresh", Long.MAX_VALUE), account,
            phone.credentials);
    }
    private static MockResponse json(String account, JSONObject body) {
        return new MockResponse().setHeader("X-Bunny-Geo-Account", account).setBody(body.toString());
    }
    // A reply with one field, for a route's lambda, which cannot throw JSONException.
    private static MockResponse json(String account, String key, Object value) {
        try { return json(account, new JSONObject().put(key, value)); }
        catch (JSONException e) { throw new AssertionError(e); }
    }
    private List<String> paths() {
        List<String> paths = new ArrayList<>();
        for (Call call : calls) paths.add(call.method() + " " + call.path());
        return paths;
    }

    /** Answers the engine routes the sync uses, as the account's collection on the phone would. */
    private static final class Collection implements Journal {
        final List<JSONObject> ratings = new ArrayList<>();
        final List<JSONObject> applied = new ArrayList<>();
        final List<JSONObject> settings = new ArrayList<>();
        @Override public JSONObject request(String route, String method, JSONObject body) throws JSONException {
            switch (route) {
                case "device/profile":
                    return new JSONObject().put("settings", new JSONObject()).put("paused", new JSONArray()).put("games", new JSONArray())
                        .put("desertGame", new JSONArray()).put("rangeGame", new JSONArray()).put("stateGame", new JSONArray());
                case "device/reviews", "device/pending": {
                    int cursor = body.getInt("cursor");
                    JSONArray events = new JSONArray();
                    for (int i = cursor; i < ratings.size() && events.length() < 8; i++) events.put(ratings.get(i));
                    return route.equals("device/pending") ? new JSONObject().put("count", ratings.size() - cursor)
                        : new JSONObject().put("events", events).put("cursor", cursor + events.length());
                }
                case "device/apply-changes": applied.add(body); return new JSONObject().put("reviews", 0).put("cards", 0);
                case "settings": settings.add(body); return new JSONObject();
                default: throw new IllegalArgumentException(route);
            }
        }
        @Override public void close() {}
        void rate(String id) throws JSONException {
            ratings.add(new JSONObject().put("id", id).put("cardId", "alpha:identify").put("grade", 3));
        }
    }
    // The account's collection open on the phone, as PhoneStore.openAccount leaves it, with a
    // stand-in for the study engine, which needs the phone's native libraries.
    private Collection openAccount(String profile) {
        phone.getWritableDatabase().execSQL("INSERT OR IGNORE INTO device_profiles(id,account,pulled) VALUES(?,?,0)",
            new Object[]{profile, phone.account()});
        Collection collection = new Collection();
        ReflectionHelpers.setField(phone, "deviceId", profile);
        ReflectionHelpers.setField(phone, "accountProfile", true);
        ReflectionHelpers.setField(phone, "journal", collection);
        return collection;
    }
    // Marks a profile as linked to the signed-in account, as ReviewUploads does after the link request.
    private void linked(String profile) throws Exception {
        phone.writeState("linked/" + profile, new JSONObject().put("account", phone.account()));
    }
    private void acknowledgeRatings() {
        replies.put("study/device/reviews", body -> {
            try {
                JSONArray receipts = new JSONArray(), events = body.getJSONArray("events");
                for (int i = 0; i < events.length(); i++)
                    receipts.put(new JSONObject().put("id", events.getJSONObject(i).getString("id")).put("status", "applied"));
                return json(A, new JSONObject().put("profile", body.getString("profile")).put("receipts", receipts));
            } catch (JSONException e) { throw new AssertionError(e); }
        });
        replies.put("study/device/link", body -> json(A, "profile", body.optString("profile")));
        replies.put("study/device/changes", body -> Samples.reply("device-changes", A));
    }

    @Test
    public void aPhoneWithNothingWaitingSendsNoRequest() throws Exception {
        login(A, "first");
        openAccount(PROFILE);
        linked(PROFILE);
        assertFalse(phone.uploads.waiting());
        assertEquals(0, phone.uploads.sync(false));
        assertEquals(0, server.getRequestCount());
    }

    @Test
    public void ratingsUploadOnceAndThePullTakesTheAccountsChangesAfterThem() throws Exception {
        login(A, "first");
        Collection collection = openAccount(PROFILE);
        acknowledgeRatings();
        assertTrue(phone.firstPullPending());
        for (int i = 0; i < 10; i++) collection.rate("00000000-0000-4000-8000-00000000000" + i);
        assertTrue(phone.uploads.waiting());
        phone.uploads.sync(true);
        assertEquals(List.of("POST study/device/link", "POST study/device/reviews", "POST study/device/reviews",
            "POST study/device/changes"), paths());
        assertEquals(PROFILE, calls.get(0).body().getString("profile"));
        assertEquals(8, calls.get(1).body().getJSONArray("events").length());
        assertEquals(2, calls.get(2).body().getJSONArray("events").length());
        assertEquals(0, calls.get(3).body().getLong("since"));
        // The phone applies the server's page as sent, after all of its own ratings uploaded.
        JSONObject applied = collection.applied.get(0), page = Samples.read("device-changes").getJSONObject("reply").getJSONObject("body");
        assertEquals(10, applied.getLong("uploadedThrough"));
        assertFalse(applied.getBoolean("profileChanges"));
        assertEquals(page.getJSONArray("reviews").toString(), applied.getJSONObject("changes").getJSONArray("reviews").toString());
        assertEquals(page.getLong("cursor"), phone.pulled(PROFILE));
        assertFalse(phone.firstPullPending());

        // Nothing new waits, so nothing goes to the server until the next pull, which starts at the cursor.
        assertFalse(phone.uploads.waiting());
        phone.uploads.sync(false);
        assertEquals(4, server.getRequestCount());
        phone.uploads.sync(true);
        assertEquals(List.of("POST study/device/changes"), paths().subList(4, paths().size()));
        assertEquals(page.getLong("cursor"), calls.get(4).body().getLong("since"));
    }

    @Test
    public void thePhonesSettingsReachTheAccountBeforeThePullAndWaitWhileTheServerIsAway() throws Exception {
        login(A, "first");
        Collection collection = openAccount(PROFILE);
        acknowledgeRatings();
        linked(PROFILE);
        phone.request("settings", "PATCH", new JSONObject().put("newPerDay", 5));
        phone.request("settings", "PATCH", new JSONObject().put("reviewsPerDay", 90));
        assertEquals(2, collection.settings.size());
        assertTrue(phone.uploads.waiting());
        replies.put("settings", body -> new MockResponse().setResponseCode(503).setHeader("X-Bunny-Geo-Account", A));
        assertThrows(ServerClient.ServerError.class, () -> phone.uploads.sync(true));
        assertTrue(phone.hasOutbox());
        assertEquals(List.of("PATCH settings"), paths());
        replies.remove("settings");
        phone.uploads.sync(true);
        assertEquals(List.of("PATCH settings", "PATCH settings", "POST study/device/changes"), paths());
        JSONObject sent = calls.get(1).body();
        assertEquals(5, sent.getInt("newPerDay"));
        assertEquals(90, sent.getInt("reviewsPerDay"));
        assertFalse(phone.hasOutbox());
        assertFalse(collection.applied.get(0).getBoolean("profileChanges"));
    }

    @Test
    public void aPhoneInAnotherZoneReportsItToTheAccountAfterThePull() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"));
        login(A, "first");
        openAccount(PROFILE);
        acknowledgeRatings();
        linked(PROFILE);
        phone.uploads.sync(true);
        assertEquals(List.of("POST study/device/changes", "PATCH settings"), paths());
        assertEquals("America/New_York", calls.get(1).body().getString("timeZone"));
    }

    // Versions up to 0.0.23 kept these rows in offline_cards and this question in state.
    private void savedBy0023(String scope, String account, String token, String phase) throws Exception {
        JSONObject event = new JSONObject().put("token", token).put("rating", 3).put("answer", new JSONObject().put("text", "Paris"))
            .put("elapsedMs", 200).put("startedAt", "2026-12-01T10:00:00.000Z").put("reviewedAt", "2026-12-01T10:00:01.000Z");
        phone.getWritableDatabase().execSQL("INSERT INTO offline_cards(scope,token,account,expires,phase,data) VALUES(?,?,?,?,?,?)",
            new Object[]{scope, token, account, Long.MAX_VALUE, phase, PhoneStore.pack(event.toString())});
    }
    private int offlineCards(String phase) {
        try (Cursor c = phone.getReadableDatabase().rawQuery("SELECT count(*) FROM offline_cards WHERE phase=?", new String[]{phase})) {
            c.moveToFirst();
            return c.getInt(0);
        }
    }

    @Test
    public void ratingsSavedBy0023ReachTheirOwnAccountOnceAndUnratedCardsAreDropped() throws Exception {
        String owner = api + "#" + A, guest = api + "#" + B;
        savedBy0023(owner, A, "refused", "queued");
        savedBy0023(owner, A, "accepted", "queued");
        savedBy0023(owner, A, "checked", "active");
        savedBy0023(owner, A, "unstarted", "ready");
        savedBy0023(guest, B, "other-account", "queued");
        phone.writeState(owner + "/session", new JSONObject().put("token", "issued").put("rating", 4)
            .put("pendingCheck", new JSONObject().put("token", "issued").put("answer", new JSONObject().put("reveal", true))));
        phone.writeState(owner + "/stats", new JSONObject().put("today", 3));
        replies.put("study/offline/review", body -> body.optString("token").equals("refused")
            ? Samples.reply("offline-review-refused", A) : json(A, "status", "applied"));
        login(A, "first");
        openAccount(PROFILE);
        linked(PROFILE);
        assertTrue(phone.uploads.waiting());
        assertEquals(0, phone.uploads.sync(false));
        assertEquals(List.of("POST study/offline/review", "POST study/offline/review", "POST study/check", "POST study/rate"), paths());
        assertEquals("refused", calls.get(0).body().getString("token"));
        assertEquals(4, calls.get(3).body().getInt("rating"));
        for (Call call : calls) assertEquals(A, call.account());
        assertEquals(1, offlineCards("set-aside"));
        assertEquals(0, offlineCards("active") + offlineCards("ready"));
        assertEquals(0, phone.readState(owner + "/session").length());
        assertEquals(0, phone.readState(owner + "/stats").length());
        // The other account's rating waits for that account.
        assertEquals(1, offlineCards("queued"));
        assertFalse(phone.uploads.waiting());
        phone.uploads.sync(false);
        assertEquals(4, server.getRequestCount());
    }

    @Test
    public void deviceStudyResumesOlderQuestionsAndKeepsProgressWithItsTokenAndProfile() throws Exception {
        // Exercise the real phone database independently of the native grading engine.
        ReflectionHelpers.setField(phone,"deviceId","first-device");
        String scope = phone.scope();
        JSONObject original = new JSONObject("{\"token\":\"one\",\"card\":{\"id\":\"alpha:locate\"}," +
            "\"offlinePlace\":{\"name\":\"Alpha\"},\"pendingCheck\":{\"checkId\":\"saved\"}}");
        phone.save("session",original);
        JSONObject checked = phone.state("session");
        assertEquals("saved",checked.getJSONObject("pendingCheck").getString("checkId"));
        checked.remove("pendingCheck");
        checked.put("result",new JSONObject().put("correct",true));
        phone.saveStudyProgress(checked);
        // The large, original question stays byte-for-byte identical through Check and rating.
        try (var row = phone.getReadableDatabase().rawQuery("SELECT value FROM state WHERE id=?",
                new String[]{scope+"/session"})) {
            assertTrue(row.moveToFirst());
            assertEquals(original.toString(),PhoneStore.unpack(row.getBlob(0)));
        }
        assertFalse(phone.state(scope+"/session/progress").has("offlinePlace"));
        phone.close();
        phone = new PhoneStore(context,api,true);
        ReflectionHelpers.setField(phone,"deviceId","other-device");
        assertEquals(0,phone.state("session").length());
        ReflectionHelpers.setField(phone,"deviceId","first-device");
        JSONObject resumed = phone.state("session");
        assertFalse(resumed.has("pendingCheck"));
        assertTrue(resumed.getJSONObject("result").getBoolean("correct"));
        assertEquals("Alpha",resumed.getJSONObject("offlinePlace").getString("name"));
        phone.saveStudyProgress(resumed.put("rating",3));
        assertEquals(3,phone.state("session").getInt("rating"));
        JSONObject next = new JSONObject("{\"token\":\"two\",\"card\":{\"id\":\"bravo:identify\"}}");
        phone.saveAdvance(next,new JSONObject());
        assertEquals(0,phone.state(scope+"/session/progress").length());
        phone.saveStudyProgress(resumed);
        assertEquals(next.toString(),phone.state("session").toString());
        phone.clearSession();
        assertEquals(0,phone.state(scope+"/session/progress").length());
    }

    @Test
    public void anExpiredRequestCannotSignOutTheNextAccount() throws Exception {
        login(B, "second");
        StudySignIn next = phone.signIn;
        login(A, "first");
        StudySignIn original = phone.signIn;
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                phone.signIn = next;
                return new MockResponse().setResponseCode(401).setHeader("X-Goog-IAP-Generated-Response", "true");
            }
        });
        assertThrows(IOException.class, () -> phone.server.request("stats", "GET", null, null));
        assertFalse(original.active());
        assertTrue(next.active());
    }

    @Test
    public void onlyARefusedIdentityEndsTheSignIn() throws Exception {
        login(A, "first");
        StudySignIn current = phone.signIn;
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return Samples.reply("unrecognized-host", A);
            }
        });
        ServerClient.ServerError kept = assertThrows(ServerClient.ServerError.class, () -> phone.server.request("stats", "GET", null, null));
        assertTrue(kept.retry);
        assertTrue(current.active());
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return Samples.reply("request-fault", A);
            }
        });
        assertFalse(assertThrows(ServerClient.ServerError.class, () -> phone.server.request("stats", "GET", null, null)).retry);
        assertTrue(current.active());
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return Samples.reply("sign-in-rejected", A);
            }
        });
        assertThrows(IOException.class, () -> phone.server.request("stats", "GET", null, null));
        assertFalse(current.active());
    }

    @Test
    public void aRejectedDeviceReviewIsKeptAndTheBatchCompletes() throws Exception {
        login(A, "first");
        // One review applies, one conflicts and one names a card the server does not know.
        JSONObject sent = Samples.read("device-reviews").getJSONObject("request");
        String profile = sent.getString("profile");
        JSONArray events = sent.getJSONArray("events");
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                try { assertEquals(sent.toString(), new JSONObject(request.getBody().readUtf8()).toString()); }
                catch (org.json.JSONException e) { throw new AssertionError(e); }
                return Samples.reply("device-reviews", A);
            }
        });
        assertEquals(1, phone.uploads.uploadDeviceBatch(profile, A, events));
        String rejected = events.getJSONObject(2).getString("id");
        JSONObject kept = phone.state("set-aside/" + profile + "/" + rejected);
        assertEquals("atlantis:identify", kept.getJSONObject("event").getString("cardId"));
        assertEquals("Unknown card.", kept.getString("error"));
        assertEquals(0, phone.state("set-aside/" + profile + "/" + events.getJSONObject(0).getString("id")).length());
        assertEquals(0, phone.state("set-aside/" + profile + "/" + events.getJSONObject(1).getString("id")).length());
    }
}
