package me.mhsb.geo;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * The signed-out collection's progress as one compressed file. Android's backup service
 * keeps this file and nothing else from the app (see res/xml/backup_rules.xml and
 * res/xml/data_extraction_rules.xml), and puts it back when the app is installed again.
 */
final class ProgressBackup {
    private ProgressBackup() {}

    static File file(Context context) {
        return new File(context.getFilesDir(), "backup/progress.json.gz");
    }

    /** Replaces the file in one step, so the backup service never copies half a file. */
    static void write(File file, String json) throws IOException {
        File folder = file.getParentFile();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Could not create the backup folder.");
        File partial = File.createTempFile("progress-", ".tmp", folder);
        try {
            try (FileOutputStream out = new FileOutputStream(partial)) {
                GZIPOutputStream zip = new GZIPOutputStream(out);
                zip.write(json.getBytes(StandardCharsets.UTF_8));
                zip.finish();
                out.getFD().sync();
            }
            if (!partial.renameTo(file)) throw new IOException("Could not replace the progress backup.");
        } finally {
            partial.delete();
        }
    }

    static String read(File file) throws IOException {
        try (InputStream in = new GZIPInputStream(new FileInputStream(file))) {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0;) text.write(buffer, 0, n);
            return text.toString(StandardCharsets.UTF_8.name());
        }
    }
}
