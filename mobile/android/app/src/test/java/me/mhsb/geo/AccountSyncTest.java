package me.mhsb.geo;

import android.content.Context;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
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
    private static final String A = "owner", B = "b".repeat(64);
    private Context context;
    private MockWebServer server;
    private PhoneStore phone;
    private String api;
    private final AtomicBoolean wrongReceipt = new AtomicBoolean();
    private final AtomicInteger ownerPosts = new AtomicInteger(), guestPosts = new AtomicInteger();

    @Before
    public void open() throws Exception {
        context = RuntimeEnvironment.getApplication();
        context.deleteDatabase("bunny-geo.db");
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String bearer = request.getHeader("Authorization");
                String actual = "Bearer first".equals(bearer) ? A : "Bearer second".equals(bearer) ? B : "";
                boolean matches =
                    actual.equals(request.getHeader("X-Bunny-Geo-Account")) && !actual.isEmpty();
                if (matches)
                    (actual.equals(A) ? ownerPosts : guestPosts).incrementAndGet();
                return new MockResponse()
                    .setResponseCode(matches ? 200 : 409)
                    .setHeader("X-Bunny-Geo-Account", wrongReceipt.get() ? B : actual)
                    .setBody("{\"status\":\"applied\"}");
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
    }
    private void login(String account, String token) throws Exception {
        phone.signIn = new StudySignIn(new StudySignIn.Configuration("test", "tenant"),
            new StudySignIn.Tokens("uid-" + token, token, "refresh", Long.MAX_VALUE), account,
            phone.credentials);
    }
    private void saveOffline(String scope, String account, String token) throws Exception {
        long now = System.currentTimeMillis();
        JSONObject pack = new JSONObject()
                              .put("nextDayAt", OfflineStudy.time(now + 60000))
                              .put("questions",
                                  new JSONArray().put(new JSONObject()
                                          .put("token", token)
                                          .put("card", new JSONObject())
                                          .put("offlinePlace", new JSONObject())));
        phone.offline.download(scope, account, pack, now);
        phone.offline.start(scope, now);
        JSONObject question = phone.offline.read(scope, now).active();
        phone.offline.check(scope, question,
            new JSONObject().put("elapsedMs", 200).put("answer", new JSONObject().put("text", "Paris")),
            new JSONArray());
        phone.offline.rate(scope, phone.offline.read(scope, now).active(), 3, now + 200);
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
    public void switchingAccountsAndRetryingNeverUploadsAnotherUsersOfflineRating() throws Exception {
        login(A, "first");
        String owner = phone.scope();
        phone.save("session", new JSONObject().put("rating", 3));
        saveOffline(owner, A, "shared-token");
        phone.close();
        phone = new PhoneStore(context, api, true);
        assertNull(phone.scope());
        assertEquals(0, phone.state("session").length());
        login(B, "second");
        String guest = phone.scope();
        assertEquals(0, phone.state("session").length());
        assertEquals(0, phone.offline.read(guest, System.currentTimeMillis()).pending());
        assertThrows(IOException.class, () -> phone.syncOffline(owner));
        assertThrows(
            IOException.class, () -> phone.request("study/offline/review", "POST", new JSONObject(), A));
        assertEquals(0, guestPosts.get());
        saveOffline(guest, B, "shared-token");
        phone.syncOffline(guest);
        assertEquals(1, guestPosts.get());
        assertNotNull(phone.offline.firstPending(owner));

        login(A, "first");
        assertEquals(3, phone.state("session").getInt("rating"));
        wrongReceipt.set(true);
        assertThrows(IOException.class, () -> phone.syncOffline(owner));
        assertNotNull(phone.offline.firstPending(owner));
        wrongReceipt.set(false);
        phone.syncOffline(owner);
        assertEquals(2, ownerPosts.get());
        assertNull(phone.offline.firstPending(owner));
        assertEquals(0, phone.syncOffline(owner));
        assertEquals(2, ownerPosts.get());
    }

    @Test
    public void aSlowBatchNeverBlocksLocalRatingsAndOnlyRetiresAcknowledgedEvents() throws Exception {
        login(A, "first");
        String scope = phone.scope();
        long now = System.currentTimeMillis();
        JSONArray questions = new JSONArray();
        for (String id : new String[]{"one","two","three"}) {
            questions.put(new JSONObject().put("token",id).put("card",new JSONObject()).put("offlinePlace",new JSONObject()));
        }
        phone.offline.download(scope,A,new JSONObject().put("nextDayAt",OfflineStudy.time(now+60000))
            .put("questions",questions),now);
        phone.offline.start(scope,now);
        JSONObject check = new JSONObject().put("answer",new JSONObject().put("reveal",true)).put("elapsedMs",0);
        phone.offline.check(scope,phone.offline.read(scope,now).active(),check,new JSONArray());
        phone.offline.rate(scope,phone.offline.read(scope,now).active(),3,now+1);
        var received = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        server.setDispatcher(new Dispatcher() {
            @Override public MockResponse dispatch(RecordedRequest request) throws InterruptedException {
                try {
                    assertEquals("/api/study/offline/exchange",request.getPath());
                    assertEquals(A,request.getHeader("X-Bunny-Geo-Account"));
                    JSONObject body = new JSONObject(request.getBody().readUtf8());
                    JSONArray events = body.getJSONArray("events");
                    assertEquals(1,events.length());
                    assertEquals("one",events.getJSONObject(0).getString("token"));
                    assertEquals(2,body.getJSONArray("held").length());
                    received.countDown();
                    if (!release.await(10,java.util.concurrent.TimeUnit.SECONDS)) return new MockResponse().setResponseCode(500);
                    return new MockResponse().setHeader("X-Bunny-Geo-Account",A).setBody(new JSONObject()
                        .put("receipts",new JSONArray().put(new JSONObject().put("token","one").put("status","applied")))
                        .put("questions",new JSONArray()).put("invalid",new JSONArray())
                        .put("nextDayAt",OfflineStudy.time(now+60000)).put("stats",new JSONObject()).toString());
                } catch (org.json.JSONException e) { throw new AssertionError(e); }
            }
        });
        var executor = java.util.concurrent.Executors.newSingleThreadExecutor();
        try (PhoneStore uploader = new PhoneStore(context,api,true)) {
            uploader.signIn = phone.signIn;
            var upload = executor.submit(() -> uploader.exchange(scope,"",true));
            try {
                assertTrue(received.await(5,java.util.concurrent.TimeUnit.SECONDS));
                phone.offline.check(scope,phone.offline.read(scope,now).active(),check,new JSONArray());
                phone.offline.rate(scope,phone.offline.read(scope,now).active(),4,now+2);
                assertEquals("three",phone.offline.read(scope,now).active().getString("token"));
                assertEquals(2,phone.offline.read(scope,now).pending());
                assertFalse(upload.isDone());
            } finally { release.countDown(); }
            assertEquals(0,upload.get(5,java.util.concurrent.TimeUnit.SECONDS).intValue());
            assertEquals("two",phone.offline.firstPending(scope).token());
            assertEquals(1,server.getRequestCount());
        } finally { executor.shutdownNow(); }
    }

    @Test
    public void eightSavedRatingsAndTheirRefillUseOneRequest() throws Exception {
        login(A, "first");
        String scope = phone.scope();
        long now = System.currentTimeMillis();
        JSONArray questions = new JSONArray(), receipts = new JSONArray();
        for (int i = 0; i < 8; i++) {
            String token = "card-" + i;
            questions.put(new JSONObject().put("token",token).put("card",new JSONObject()).put("offlinePlace",new JSONObject()));
            receipts.put(new JSONObject().put("token",token).put("status","applied"));
        }
        String expires = OfflineStudy.time(now + 60000);
        phone.offline.download(scope,A,new JSONObject().put("nextDayAt",expires).put("questions",questions),now);
        phone.offline.start(scope,now);
        JSONObject check = new JSONObject().put("answer",new JSONObject().put("reveal",true)).put("elapsedMs",0);
        for (int i = 0; i < 8; i++) {
            phone.offline.check(scope,phone.offline.read(scope,now).active(),check,new JSONArray());
            phone.offline.rate(scope,phone.offline.read(scope,now).active(),3,now+i);
        }
        String reply = new JSONObject().put("nextDayAt",expires).put("questions",new JSONArray())
            .put("receipts",receipts).put("invalid",new JSONArray()).put("stats",new JSONObject()).toString();
        server.setDispatcher(new Dispatcher() {
            @Override public MockResponse dispatch(RecordedRequest request) {
                return new MockResponse().setHeader("X-Bunny-Geo-Account",A).setBody(reply);
            }
        });
        assertEquals(0,phone.exchange(scope,"",true));
        assertEquals(1,server.getRequestCount());
        assertEquals(8,new JSONObject(server.takeRequest().getBody().readUtf8()).getJSONArray("events").length());
        assertNull(phone.offline.firstPending(scope));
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
        assertThrows(IOException.class, () -> phone.request("stats", "GET", null));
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
                return new MockResponse().setResponseCode(403).setBody("{\"error\":\"Unrecognized host.\",\"retry\":true}");
            }
        });
        PhoneStore.ServerError kept = assertThrows(PhoneStore.ServerError.class, () -> phone.request("stats", "GET", null));
        assertTrue(kept.retry);
        assertTrue(current.active());
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return new MockResponse().setResponseCode(400).setBody("{\"error\":\"Invalid rating.\",\"retry\":false}");
            }
        });
        assertFalse(assertThrows(PhoneStore.ServerError.class, () -> phone.request("stats", "GET", null)).retry);
        assertTrue(current.active());
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return new MockResponse().setResponseCode(403)
                    .setBody("{\"error\":\"This Google account does not have access.\",\"retry\":true,\"signIn\":\"rejected\"}");
            }
        });
        assertThrows(IOException.class, () -> phone.request("stats", "GET", null));
        assertFalse(current.active());
    }

    @Test
    public void aReviewTheServerCanNeverAcceptIsSetAsideAndTheNextOneUploads() throws Exception {
        login(A, "first");
        String scope = phone.scope();
        long now = System.currentTimeMillis();
        JSONArray questions = new JSONArray();
        for (String token : new String[]{"refused", "accepted"})
            questions.put(new JSONObject().put("token", token).put("card", new JSONObject()).put("offlinePlace", new JSONObject()));
        phone.offline.download(scope, A, new JSONObject().put("nextDayAt", OfflineStudy.time(now + 60000)).put("questions", questions), now);
        for (int i = 0; i < 2; i++) {
            phone.offline.start(scope, now);
            phone.offline.check(scope, phone.offline.read(scope, now).active(),
                new JSONObject().put("elapsedMs", 200).put("answer", new JSONObject().put("text", "Paris")), new JSONArray());
            phone.offline.rate(scope, phone.offline.read(scope, now).active(), 3, now + 200 + i);
        }
        java.util.List<String> sent = new java.util.concurrent.CopyOnWriteArrayList<>();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String token;
                try { token = new JSONObject(request.getBody().readUtf8()).getString("token"); }
                catch (Exception e) { return new MockResponse().setResponseCode(500); }
                sent.add(token);
                MockResponse reply = new MockResponse().setHeader("X-Bunny-Geo-Account", A);
                return token.equals("refused")
                    ? reply.setResponseCode(409).setBody(
                        "{\"error\":\"This offline question already has a different rating or answer.\",\"retry\":false}")
                    : reply.setBody("{\"status\":\"applied\"}");
            }
        });
        assertEquals(0, phone.syncOffline(scope));
        assertEquals(java.util.List.of("refused", "accepted"), sent);
        assertNull(phone.offline.firstPending(scope));
        assertEquals(0, phone.offline.read(scope, System.currentTimeMillis()).pending());
        try (var kept = phone.getReadableDatabase().rawQuery(
                "SELECT token FROM offline_cards WHERE scope=? AND phase='set-aside'", new String[]{scope})) {
            assertTrue(kept.moveToFirst());
            assertEquals("refused", kept.getString(0));
        }
        phone.syncOffline(scope);
        assertEquals(2, sent.size());
    }

    @Test
    public void aRejectedDeviceReviewIsKeptAndTheBatchCompletes() throws Exception {
        login(A, "first");
        JSONArray events = new JSONArray()
            .put(new JSONObject().put("id", "first-review").put("cardId", "alpha:locate"))
            .put(new JSONObject().put("id", "second-review").put("cardId", "atlantis:locate"));
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return new MockResponse().setHeader("X-Bunny-Geo-Account", A).setBody(
                    "{\"profile\":\"phone\",\"receipts\":[{\"id\":\"first-review\",\"status\":\"conflict\"},"
                    + "{\"id\":\"second-review\",\"status\":\"rejected\",\"error\":\"Unknown card.\"}]}");
            }
        });
        assertEquals(1, phone.uploadDeviceBatch("phone", A, events));
        JSONObject kept = phone.state("set-aside/phone/second-review");
        assertEquals("atlantis:locate", kept.getJSONObject("event").getString("cardId"));
        assertEquals("Unknown card.", kept.getString("error"));
    }
}
