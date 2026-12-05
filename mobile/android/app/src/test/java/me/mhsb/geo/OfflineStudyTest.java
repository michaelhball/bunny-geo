package me.mhsb.geo;

import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE)
public class OfflineStudyTest {
    private static final long NOW = 1764590400000L;
    private static final String A = "unit/first", B = "unit/second";
    private Context context;
    private PhoneStore phone;

    @Before public void setup() {
        context = RuntimeEnvironment.getApplication();
        context.deleteDatabase("bunny-geo.db");
        phone = new PhoneStore(context);
    }
    @After public void cleanup() {
        phone.close();
        context.deleteDatabase("bunny-geo.db");
    }
    private JSONObject pack(long expiry, String... ids) throws Exception {
        JSONArray qs = new JSONArray();
        for (String id : ids) qs.put(new JSONObject().put("token",id)
            .put("card",new JSONObject().put("mode","identify"))
            .put("offlinePlace",new JSONObject().put("name","Fixture")));
        return new JSONObject().put("questions",qs).put("nextDayAt",OfflineStudy.time(expiry));
    }

    @Test public void ratingsSurviveRestartAndOnlyTerminalReceiptsClearTheirOwnAccount() throws Exception {
        phone.offline.download(A,"server-a",pack(NOW+10000,"first","second"),NOW);
        phone.offline.download(B,"server-b",pack(NOW+10000,"first"),NOW);
        phone.offline.start(A,NOW);
        var question = phone.offline.read(A,NOW).active();
        var check = new JSONObject().put("elapsedMs",750).put("answer",new JSONObject().put("text","Paris"));
        phone.offline.check(A,question,check,new JSONArray());
        phone.close();
        phone = new PhoneStore(context);
        var active = phone.offline.read(A,NOW+800).active();
        assertTrue(active.has("result"));
        phone.offline.rate(A,active,3,NOW+1000);
        assertThrows(IOException.class,()->phone.offline.rate(A,active,3,NOW+1000));
        assertEquals("second",phone.offline.read(A,NOW+1000).active().getString("token"));
        phone.close();
        phone = new PhoneStore(context);
        var restored = phone.offline.firstPending(A);
        assertEquals("server-a",restored.account());
        assertEquals("Paris",restored.event().getJSONObject("answer").getString("text"));
        assertEquals(OfflineStudy.time(NOW),restored.event().getString("startedAt"));
        assertEquals(OfflineStudy.time(NOW+1000),restored.event().getString("reviewedAt"));
        assertEquals(750,restored.event().getLong("elapsedMs"));
        assertEquals(3,restored.event().getInt("rating"));
        assertNull(phone.offline.firstPending(B));
        assertEquals(1,phone.offline.read(B,NOW).available());
        assertThrows(IOException.class,()->phone.offline.acknowledge(A,restored,new JSONObject().put("status","retry")));
        assertEquals(restored.event().toString(),phone.offline.firstPending(A).event().toString());

        var second = phone.offline.read(A,NOW+2000).active();
        phone.offline.check(A,second,check,new JSONArray());
        phone.offline.rate(A,phone.offline.read(A,NOW+2000).active(),2,NOW+2600);
        assertEquals(2,phone.offline.read(A,NOW+2600).pending());
        phone.offline.acknowledge(A,restored,new JSONObject().put("status","conflict").put("authenticatedAccount","server-a"));
        var next = phone.offline.firstPending(A);
        assertEquals("second",next.token());
        phone.offline.acknowledge(A,next,new JSONObject().put("status","applied").put("authenticatedAccount","server-a"));
        assertNull(phone.offline.firstPending(A));
        assertEquals(1,phone.offline.read(B,NOW).available());
    }
    @Test public void dayBoundaryExpiresUnstartedCardsButKeepsInFlightAnswers() throws Exception {
        long midnight = NOW+1000;
        phone.offline.download(A,"owner",pack(midnight,"one","two"),NOW);
        phone.offline.start(A,NOW+100);
        phone.offline.pause(A,phone.offline.read(A,NOW).active());
        phone.offline.start(A,NOW+200);
        var active = phone.offline.read(A,midnight+100);
        assertEquals(0,active.available());
        assertEquals("one",active.active().getString("token"));
        phone.offline.check(A,active.active(),new JSONObject().put("elapsedMs",900)
            .put("answer",new JSONObject().put("reveal",true)),new JSONArray());
        phone.offline.rate(A,phone.offline.read(A,midnight+100).active(),1,midnight+200);
        phone.offline.start(A,midnight+300);
        assertFalse(phone.offline.read(A,midnight+300).active().has("card"));
        assertEquals(1,phone.offline.read(A,midnight+300).pending());
        assertThrows(IOException.class,()->phone.offline.download(A,"owner",pack(midnight+10000,"new"),midnight+300));
    }
    @Test public void upgradeKeepsCheckedPromptsAndQueuedEventsFromVersionThree() throws Exception {
        phone.close();
        JSONObject old = new JSONObject().put("card",new JSONObject()).put("offlinePlace",new JSONObject())
            .put("token","active").put("receivedAt",NOW).put("result",new JSONObject().put("selfGrade",true))
            .put("pendingCheck",new JSONObject().put("answer",new JSONObject().put("reveal",true)).put("elapsedMs",10));
        try (SQLiteDatabase v3 = context.openOrCreateDatabase("bunny-geo.db",Context.MODE_PRIVATE,null)) {
            v3.execSQL("CREATE TABLE offline_cards(scope TEXT NOT NULL, token TEXT NOT NULL, account TEXT NOT NULL," +
                "expires INTEGER NOT NULL, phase TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(scope,token))");
            v3.execSQL("INSERT INTO offline_cards VALUES(?,?,?,?,?,?)",
                new Object[]{A,"active","owner",NOW+1000,"active",PhoneStore.pack(old.toString())});
            v3.execSQL("INSERT INTO offline_cards VALUES(?,?,?,?,?,?)",
                new Object[]{A,"earlier","owner",NOW+1000,"queued",PhoneStore.pack("{\"token\":\"earlier\"}")});
            v3.setVersion(3);
        }
        phone = new PhoneStore(context);
        var saved = phone.offline.read(A,NOW);
        assertEquals(1,saved.pending());
        assertTrue(saved.active().getJSONObject("result").getBoolean("selfGrade"));
        phone.offline.rate(A,saved.active(),3,NOW+800);
        assertEquals(2,phone.offline.batch(A,NOW+800).events().length());
        assertEquals(0,phone.offline.read(B,NOW).pending());
    }

    @Test public void badBatchReceiptRollsBackEarlierAcknowledgements() throws Exception {
        phone.offline.download(A,"owner",pack(NOW+5000,"one","two"),NOW);
        phone.offline.start(A,NOW);
        JSONObject check = new JSONObject().put("answer",new JSONObject().put("reveal",true)).put("elapsedMs",0);
        for (int i=0; i<2; i++) {
            phone.offline.check(A,phone.offline.read(A,NOW).active(),check,new JSONArray());
            phone.offline.rate(A,phone.offline.read(A,NOW).active(),3,NOW+1000);
        }
        var batch = phone.offline.batch(A,NOW+1000);
        JSONObject response = new JSONObject().put("authenticatedAccount","owner")
            .put("receipts",new JSONArray().put(new JSONObject().put("token","one").put("status","applied"))
                .put(new JSONObject().put("token","other-token").put("status","applied")))
            .put("questions",new JSONArray()).put("nextDayAt",OfflineStudy.time(NOW+5000));
        assertThrows(IOException.class,()->phone.offline.accept(A,"owner",batch,response,NOW+1000));
        assertEquals(2,phone.offline.read(A,NOW+1000).pending());
    }
    @Test public void upgradeKeepsThePreviousPendingReview() throws Exception {
        phone.close();
        try (SQLiteDatabase v1 = context.openOrCreateDatabase("bunny-geo.db",Context.MODE_PRIVATE,null)) {
            v1.execSQL("CREATE TABLE state (id TEXT PRIMARY KEY, value BLOB NOT NULL)");
            v1.execSQL("INSERT INTO state VALUES ('session',?)",
                new Object[]{PhoneStore.pack(new JSONObject().put("rating",3).toString())});
            v1.setVersion(1);
        }
        phone = new PhoneStore(context);
        assertEquals(3,phone.state("session").getInt("rating"));
        assertEquals(0,phone.offline.read(A,NOW).available());
    }
}
