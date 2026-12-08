package me.mhsb.geo;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/** The app's own database, as version 0.0.21 left it, opens in the current app with nothing lost. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, manifest = Config.NONE)
public class AppDatabaseUpgradeTest {
    private static final String SCOPE = "https://example.test/api/#owner";
    private Context context;

    @Before
    public void open() { context = RuntimeEnvironment.getApplication(); context.deleteDatabase("bunny-geo.db"); }

    @After
    public void close() { context.deleteDatabase("bunny-geo.db"); }

    @Test
    public void pendingUploadsProfilesAndSavedStateSurviveTheUpgradeFrom0021() throws Exception {
        JSONObject event = new JSONObject().put("token", "queued-token").put("rating", 3).put("answer", new JSONObject().put("text", "Peru"));
        JSONObject session = new JSONObject().put("token", "open-question").put("rating", 4);
        // Version 3 of the database, created by 0.0.21's PhoneStore.onCreate.
        try (SQLiteDatabase old = SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath("bunny-geo.db"), null)) {
            old.execSQL("CREATE TABLE state (id TEXT PRIMARY KEY, value BLOB NOT NULL)");
            old.execSQL("CREATE TABLE places (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, center TEXT, geometry BLOB)");
            old.execSQL("CREATE INDEX names ON places(name COLLATE NOCASE)");
            old.execSQL("CREATE TABLE offline_cards(scope TEXT NOT NULL, token TEXT NOT NULL, "
                + "account TEXT NOT NULL, expires INTEGER NOT NULL, phase TEXT NOT NULL, data BLOB NOT NULL, "
                + "PRIMARY KEY(scope,token))");
            old.execSQL("CREATE TABLE device_profiles(id TEXT PRIMARY KEY, account TEXT, cursor INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0)");
            old.execSQL("CREATE UNIQUE INDEX unlinked_device ON device_profiles((1)) WHERE account IS NULL");
            old.execSQL("INSERT INTO state VALUES(?,?)", new Object[]{SCOPE + "/session", PhoneStore.pack(session.toString())});
            old.execSQL("INSERT INTO offline_cards VALUES(?,?,?,?,?,?)",
                new Object[]{SCOPE, "queued-token", "owner", 0, "queued", PhoneStore.pack(event.toString())});
            old.execSQL("INSERT INTO device_profiles VALUES('11111111-1111-4111-8111-111111111111',?,7,0)", new Object[]{SCOPE});
            old.execSQL("INSERT INTO device_profiles(id) VALUES('22222222-2222-4222-8222-222222222222')");
            old.setVersion(3);
        }

        try (PhoneStore phone = new PhoneStore(context, "https://example.test/api/", true)) {
            SQLiteDatabase db = phone.getReadableDatabase();
            assertEquals(5, db.getVersion());
            OfflineStudy.Pending pending = phone.offline.firstPending(SCOPE);
            assertEquals("queued-token", pending.token());
            assertEquals(event.toString(), pending.event().toString());
            try (Cursor rows = db.rawQuery("SELECT id,account,cursor,finished,pulled FROM device_profiles ORDER BY id", null)) {
                assertTrue(rows.moveToNext());
                assertEquals(SCOPE, rows.getString(1));
                assertEquals(7, rows.getInt(2));
                assertTrue(rows.isNull(4));
                assertTrue(rows.moveToNext());
                assertTrue(rows.isNull(1));
            }
            try (Cursor row = db.rawQuery("SELECT value FROM state WHERE id=?", new String[]{SCOPE + "/session"})) {
                assertTrue(row.moveToFirst());
                assertEquals(session.toString(), PhoneStore.unpack(row.getBlob(0)));
            }
            try (Cursor row = db.rawQuery("SELECT progress FROM offline_cards WHERE token='queued-token'", null)) {
                assertTrue(row.moveToFirst());
                assertTrue(row.isNull(0));
            }
        }
    }

    @Test
    public void savedRatingsAndProfilesSurviveTheUpgradeFrom0023() throws Exception {
        JSONObject event = new JSONObject().put("token", "queued-token").put("rating", 2);
        // Version 4 of the database, created by 0.0.23's PhoneStore.onCreate.
        try (SQLiteDatabase old = SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath("bunny-geo.db"), null)) {
            old.execSQL("CREATE TABLE state (id TEXT PRIMARY KEY, value BLOB NOT NULL)");
            old.execSQL("CREATE TABLE places (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, center TEXT, geometry BLOB)");
            old.execSQL("CREATE INDEX names ON places(name COLLATE NOCASE)");
            old.execSQL("CREATE TABLE offline_cards(scope TEXT NOT NULL, token TEXT NOT NULL, "
                + "account TEXT NOT NULL, expires INTEGER NOT NULL, phase TEXT NOT NULL, data BLOB NOT NULL, progress BLOB, "
                + "PRIMARY KEY(scope,token))");
            old.execSQL("CREATE TABLE device_profiles(id TEXT PRIMARY KEY, account TEXT, cursor INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0)");
            old.execSQL("CREATE UNIQUE INDEX unlinked_device ON device_profiles((1)) WHERE account IS NULL");
            old.execSQL("INSERT INTO offline_cards VALUES(?,?,?,?,?,?,NULL)",
                new Object[]{SCOPE, "queued-token", "owner", 0, "queued", PhoneStore.pack(event.toString())});
            old.execSQL("INSERT INTO device_profiles VALUES('11111111-1111-4111-8111-111111111111',?,12,1)", new Object[]{SCOPE});
            old.setVersion(4);
        }
        try (PhoneStore phone = new PhoneStore(context, "https://example.test/api/", true)) {
            SQLiteDatabase db = phone.getReadableDatabase();
            assertEquals(5, db.getVersion());
            assertEquals(event.toString(), phone.offline.firstPending(SCOPE).event().toString());
            try (Cursor row = db.rawQuery("SELECT cursor,finished,pulled FROM device_profiles", null)) {
                assertTrue(row.moveToFirst());
                assertEquals(12, row.getInt(0));
                assertEquals(1, row.getInt(1));
                assertTrue(row.isNull(2));
            }
        }
    }
}
