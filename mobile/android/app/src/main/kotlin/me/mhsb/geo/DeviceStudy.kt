package me.mhsb.geo

import android.content.Context
import androidx.core.net.toUri
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.function
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.TimeZone
import java.util.UUID

/** An app-private SQLite collection. QuickJS runs the same study rules as the website. */
internal class DeviceStudy(context: Context, profile: String) : Journal {
    private val db: SQLiteConnection
    private val js = QuickJs.create(Dispatchers.Unconfined)
    private var input = ""
    init {
        val dir = File(context.noBackupFilesDir, "study")
        dir.mkdirs()
        val catalog = installCatalog(context, dir)
        val file = File(dir, UUID.fromString(profile).toString() + ".sqlite")
        if (!file.exists()) install(context, "collection.db", dir, file)
        db = BundledSQLiteDriver().open(file.path)
        try {
            db.prepare("PRAGMA foreign_keys=ON").use { it.step() }
            // The place catalog this build ships, which the collection reads its places from.
            db.prepare("ATTACH DATABASE ? AS catalog").use { it.bindText(1, catalog.path); it.step() }
            // The upload job reads the same collection on its own connection while the app saves ratings.
            db.prepare("PRAGMA busy_timeout=5000").use { it.step() }
            val digest = MessageDigest.getInstance("SHA-256")
            js.function("deviceUuid") { _: Array<Any?> -> UUID.randomUUID().toString() }
            js.function("deviceZone") { _: Array<Any?> -> TimeZone.getDefault().id }
            js.function("deviceHash") { args: Array<Any?> ->
                digest.digest((args[0] as String).toByteArray()).toHexString()
            }
            js.function("deviceSql") { args: Array<Any?> ->
                query(args[0] as String, args[1] as String, args[2] as List<*>)
            }
            js.function("deviceInput") { _: Array<Any?> -> input }
            js.function("deviceMigrations") { _: Array<Any?> ->
                context.assets.open("migrations.json").bufferedReader().use { it.readText() }
            }
            js.function("deviceBackup") { args: Array<Any?> -> backup(file, (args[0] as Number).toInt()); "" }
            context.assets.open("study.js").bufferedReader().use {
                val script = it.readText()
                runBlocking { js.evaluate<Any?>(script + "\n;void 0;", asModule = false) }
            }
            // The engine brings the collection up to its schema before it opens it.
            val migration = JSONObject(runBlocking { js.evaluate<String>("bunnyStudy.migrate()", asModule = false) })
            check(!migration.has("error")) { migration.getString("error") }
        } catch (e: Throwable) {
            close()
            throw e
        }
    }

    /** Copies an asset to file, so that file appears complete or not at all. */
    private fun install(context: Context, asset: String, dir: File, file: File) {
        val partial = File.createTempFile("install-", ".tmp", dir)
        try {
            context.assets.open(asset).use { src ->
                partial.outputStream().use { out -> src.copyTo(out); out.fd.sync() }
            }
            check(partial.renameTo(file)) { "Could not install $asset." }
        } finally { partial.delete() }
    }

    /** The place catalog of this build, copied out of the app once. Catalogs of earlier builds are removed. */
    private fun installCatalog(context: Context, dir: File): File {
        val revision = context.assets.open("places.revision").bufferedReader().use { it.readText().trim() }
        val file = File(dir, "places-$revision.db")
        if (!file.exists()) {
            install(context, "places.db", dir, file)
            dir.listFiles { f -> f.name.startsWith("places-") && f.name.endsWith(".db") && f != file }?.forEach { it.delete() }
        }
        return file
    }

    /** Copies the collection aside before the engine upgrades it, once for each schema version. */
    private fun backup(file: File, version: Int) {
        val backup = File(file.parentFile, file.name + ".before-v" + version)
        if (backup.exists()) return
        val partial = File.createTempFile("migration-", ".sqlite", file.parentFile)
        try {
            db.prepare("VACUUM INTO ?").use { it.bindText(1,partial.path); it.step() }
            check(partial.renameTo(backup)) { "Could not back up local progress before updating." }
        } finally { partial.delete() }
    }

    private fun query(mode: String, sql: String, args: List<*>): String {
        db.prepare(sql).use { stmt ->
            for ((i, value) in args.withIndex()) {
                when (value) {
                    null -> stmt.bindNull(i+1)
                    is String -> stmt.bindText(i+1,value)
                    is Double -> stmt.bindDouble(i+1,value)
                    is Number -> stmt.bindLong(i+1,value.toLong())
                    else -> error("Invalid study database parameter")
                }
            }
            if (mode == "run") { stmt.step(); return "" }
            val rows = JSONArray()
            while (stmt.step()) {
                val row = JSONObject()
                for (i in 0 until stmt.getColumnCount()) {
                    val value: Any = when (stmt.getColumnType(i)) {
                        1 -> stmt.getLong(i)
                        2 -> stmt.getDouble(i)
                        3 -> stmt.getText(i)
                        else -> JSONObject.NULL
                    }
                    row.put(stmt.getColumnName(i),value)
                }
                if (mode == "get") return row.toString()
                rows.put(row)
            }
            return if (mode == "get") "null" else rows.toString()
        }
    }

    override fun request(route: String, method: String, body: JSONObject?): JSONObject = JSONObject(text(route, method, body))

    /** The engine's reply as JSON text, for a caller that stores it without reading it. */
    @Synchronized fun text(route: String, method: String, body: JSONObject?): String {
        val uri = "study://local/$route".toUri()
        val query = JSONObject()
        for (key in uri.queryParameterNames) query.put(key, uri.getQueryParameter(key))
        input = JSONArray().put(uri.encodedPath!!.drop(1)).put(query).put(method).put(body ?: JSONObject()).toString()
        try {
            return runBlocking { js.evaluate<String>("bunnyStudy.request(...JSON.parse(deviceInput()))", asModule=false) }
        } finally { input = "" }
    }

    fun names(): List<PlaceName> {
        val rows = mutableListOf<PlaceName>()
        db.prepare("""SELECT id,json_extract(data,'$.name'),json_extract(data,'$.kind') FROM places
            WHERE archived=0 AND json_extract(data,'$.geometry') IS NOT NULL ORDER BY 2 COLLATE NOCASE""").use {
            while (it.step()) {
                val name = it.getText(1)
                rows.add(PlaceName(it.getText(0),name,it.getText(2),name.lowercase(java.util.Locale.ROOT)))
            }
        }
        return rows
    }

    @Synchronized override fun close() { js.close(); db.close() }
}
