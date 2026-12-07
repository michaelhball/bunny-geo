package me.mhsb.geo

import android.content.Context
import android.net.Uri
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.function
import com.dokar.quickjs.evaluate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.security.MessageDigest
import java.util.TimeZone
import java.util.UUID

/** An app-private SQLite collection. QuickJS runs the same study rules as the website. */
internal class DeviceStudy(context: Context, profile: String) : Closeable {
    private val db: SQLiteConnection
    private val js = QuickJs.create(Dispatchers.Unconfined)
    private var input = ""
    init {
        val dir = File(context.noBackupFilesDir, "study")
        dir.mkdirs()
        val file = File(dir, UUID.fromString(profile).toString() + ".sqlite")
        if (!file.exists()) {
            val partial = File.createTempFile("catalog-", ".tmp", dir)
            try {
                context.assets.open("catalog.db").use { src ->
                    partial.outputStream().use { out -> src.copyTo(out); out.fd.sync() }
                }
                check(partial.renameTo(file)) { "Could not install the study collection." }
            } finally { partial.delete() }
        }
        db = BundledSQLiteDriver().open(file.path)
        try {
            db.prepare("PRAGMA foreign_keys=ON").use { it.step() }
            migrate(context, file)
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
            context.assets.open("study.js").bufferedReader().use {
                val script = it.readText()
                runBlocking { js.evaluate<Any?>(script + "\n;void 0;", asModule = false) }
            }
        } catch (e: Throwable) {
            close()
            throw e
        }
    }

    private fun migrate(context: Context, file: File) {
        val steps = context.assets.open("migrations.json").bufferedReader().use { JSONArray(it.readText()) }
        val version = db.prepare("PRAGMA user_version").use { it.step(); it.getInt(0) }
        check(version <= steps.length()) { "Open this collection with a newer version of bunnygeo." }
        if (version == steps.length()) return
        val backup = File(file.parentFile, file.name + ".before-v" + steps.length())
        if (!backup.exists()) {
            val partial = File.createTempFile("migration-", ".sqlite", file.parentFile)
            try {
                db.prepare("VACUUM INTO ?").use { it.bindText(1,partial.path); it.step() }
                check(partial.renameTo(backup)) { "Could not back up local progress before updating." }
            } finally { partial.delete() }
        }
        db.prepare("BEGIN IMMEDIATE").use { it.step() }
        try {
            for (i in version until steps.length()) {
                val statements = steps.getJSONArray(i)
                for (j in 0 until statements.length()) db.prepare(statements.getString(j)).use { it.step() }
                db.prepare("PRAGMA user_version=" + (i+1)).use { it.step() }
            }
            db.prepare("COMMIT").use { it.step() }
        } catch (e: Throwable) {
            db.prepare("ROLLBACK").use { it.step() }
            throw e
        }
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

    fun request(route: String, method: String, body: JSONObject?): JSONObject = JSONObject(text(route, method, body))

    /** The engine's reply as JSON text, for a caller that stores it without reading it. */
    @Synchronized fun text(route: String, method: String, body: JSONObject?): String {
        val uri = Uri.parse("study://local/" + route)
        val query = JSONObject()
        for (key in uri.queryParameterNames) query.put(key, uri.getQueryParameter(key))
        input = JSONArray().put(uri.encodedPath!!.drop(1)).put(query).put(method).put(body ?: JSONObject()).toString()
        try {
            return runBlocking { js.evaluate<String>("bunnyStudy.request(...JSON.parse(deviceInput()))", asModule=false) }
        } finally { input = "" }
    }

    fun names(): List<PhoneStore.PlaceName> {
        val rows = mutableListOf<PhoneStore.PlaceName>()
        db.prepare("""SELECT id,json_extract(data,'$.name'),json_extract(data,'$.kind') FROM places
            WHERE archived=0 AND json_extract(data,'$.geometry') IS NOT NULL ORDER BY 2 COLLATE NOCASE""").use {
            while (it.step()) {
                val name = it.getText(1)
                rows.add(PhoneStore.PlaceName(it.getText(0),name,it.getText(2),name.lowercase(java.util.Locale.ROOT)))
            }
        }
        return rows
    }

    @Synchronized override fun close() { js.close(); db.close() }
}
